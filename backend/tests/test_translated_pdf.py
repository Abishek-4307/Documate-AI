"""Backend tests for Phase 13 Task 3: Multilingual Translated & Bilingual PDF Generation."""

from collections.abc import Generator
import hashlib
import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
import pymupdf
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.repositories.document_repository import DocumentRepository
from app.services import ai_chat_service, translated_pdf_service
from main import app

TEST_SECRET_KEY = "test-only-translated-pdf-secret-do-not-use-prod-5512"


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture
def pdf_export_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))

    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    ai_chat_service.ai_chat_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    ai_chat_service.ai_chat_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "PDF Export Tester",
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    res = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _build_pdf_with_pages(count: int) -> bytes:
    doc = pymupdf.open()
    for idx in range(1, count + 1):
        page = doc.new_page(width=595, height=842)
        page.insert_text((50, 72), f"Source PDF original page {idx}.", fontsize=11)
    try:
        return doc.tobytes()
    finally:
        doc.close()


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str, raw: bytes) -> dict:
    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert res.status_code == 201
    return res.json()


def _make_translation_payload(
    *,
    document_id: str,
    filename: str = "contract.pdf",
    source_code: str = "en",
    target_code: str = "es",
    target_name: str = "Spanish",
    target_native: str = "Español",
    target_script: str = "Latin",
    target_family: str = "latin",
    bcp47: str = "es",
    rtl: bool = False,
    compact: bool = False,
    ocr_pages_count: int = 0,
    pages: list[dict],
) -> dict:
    return {
        "document_id": document_id,
        "document_filename": filename,
        "source_language": {
            "detected_primary_language": {
                "code": source_code,
                "english_name": "English",
                "native_name": "English",
                "script": "Latin",
                "script_family": "latin",
                "bcp47_tag": "en",
                "direction": "ltr",
                "rtl": False,
                "compact_script": False,
            },
            "detected_languages": [],
            "is_mixed_language": False,
            "ambiguous": False,
            "detection_method": "user_specified",
            "confidence": 1.0,
            "confidence_band": "high",
            "notes": [],
        },
        "target_language": {
            "code": target_code,
            "english_name": target_name,
            "native_name": target_native,
            "script": target_script,
            "script_family": target_family,
            "bcp47_tag": bcp47,
            "direction": "rtl" if rtl else "ltr",
            "rtl": rtl,
            "compact_script": compact,
        },
        "tone": "legal",
        "model_used": "gpt-4o-mini",
        "total_document_pages": max(len(pages), max(p["page_number"] for p in pages)),
        "requested_page_numbers": [p["page_number"] for p in pages],
        "translated_page_count": sum(1 for p in pages if p["translated_text"].strip()),
        "pages": pages,
        "uncertain_phrases": [],
        "untranslated_segments": [],
        "completeness_warnings": [],
        "completeness_status": "complete",
        "metadata": {
            "digital_pages_count": len(pages) - ocr_pages_count,
            "ocr_pages_count": ocr_pages_count,
            "empty_pages_count": 0,
            "batches_processed": 1,
            "total_batches": 1,
            "max_pages_limit": 20,
            "max_batch_input_chars": 7500,
            "partial_due_to_budget": False,
            "ocr_language_used": "eng",
            "glossary_terms_applied": 0,
            "prompt_injection_guards_applied": True,
        },
    }


def _pixmap_has_dark_ink(page: pymupdf.Page) -> bool:
    pix = page.get_pixmap(dpi=120, alpha=False)
    # Verify page contains non-white rendered ink pixels (not blank)
    samples = pix.samples
    dark_pixels = sum(1 for i in range(0, len(samples), 3) if samples[i] < 120)
    return dark_pixels > 50


def test_translated_only_and_bilingual_multipage_storage_and_download(
    pdf_export_client: TestClient,
    tmp_path: Path,
) -> None:
    headers = _auth_headers(pdf_export_client, "pdfgen@example.com")
    source_bytes = _build_pdf_with_pages(3)
    original_sha = hashlib.sha256(source_bytes).hexdigest()
    source_doc = _upload_pdf(pdf_export_client, headers, "master_agreement.pdf", source_bytes)

    pages = [
        {
            "page_number": 1,
            "extraction_source": "digital_text",
            "original_text": "# Section 1\nOriginal English paragraph one.",
            "translated_text": (
                "# Sección 1\n"
                "Párrafo uno con encabezados, viñetas y tabla.\n\n"
                "- Obligación de confidencialidad\n"
                "- Pago neto en 30 días\n\n"
                "| Concepto | Monto |\n"
                "| --- | --- |\n"
                "| Cuota mensual | $5,000 |"
            ),
            "source_direction": "ltr",
            "target_direction": "ltr",
            "contains_rtl": False,
            "mixed_direction": False,
            "detected_scripts": ["Latin"],
            "is_complete": True,
        },
        {
            "page_number": 2,
            "extraction_source": "ocr",
            "original_text": "Scanned notice page two with identifier DOC-88.",
            "translated_text": "Aviso escaneado página dos con identificador DOC-88.",
            "source_direction": "ltr",
            "target_direction": "ltr",
            "contains_rtl": False,
            "mixed_direction": False,
            "detected_scripts": ["Latin"],
            "is_complete": True,
        },
        {
            "page_number": 3,
            "extraction_source": "digital_text",
            "original_text": "Closing signature clause page three.",
            "translated_text": "Cláusula final de firma página tres.",
            "source_direction": "ltr",
            "target_direction": "ltr",
            "contains_rtl": False,
            "mixed_direction": False,
            "detected_scripts": ["Latin"],
            "is_complete": True,
        },
    ]
    translation_payload = _make_translation_payload(
        document_id=source_doc["id"],
        filename="master_agreement.pdf",
        ocr_pages_count=1,
        pages=pages,
    )

    # 1. Translated-only A4 generation (no AI API call needed)
    res_trans = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers,
        json={
            "translation": translation_payload,
            "output_format": "translated_only",
            "page_size": "a4",
            "font_size": "standard",
        },
    )
    assert res_trans.status_code == 201
    t_body = res_trans.json()
    assert t_body["output_format"] == "translated_only"
    assert t_body["source_document_id"] == source_doc["id"]
    assert t_body["document"]["id"] != source_doc["id"]
    assert t_body["document"]["mime_type"] == "application/pdf"
    assert t_body["source_pages_included"] == [1, 2, 3]
    assert len(t_body["layout_notes"]) >= 1  # OCR reconstruction note included

    # Download generated translated-only PDF and verify content
    dl_trans = pdf_export_client.get(t_body["download_url"], headers=headers)
    assert dl_trans.status_code == 200
    assert dl_trans.headers["content-type"].startswith("application/pdf")
    reader_trans = PdfReader(io.BytesIO(dl_trans.content))
    assert len(reader_trans.pages) >= 3
    with pymupdf.open(stream=dl_trans.content, filetype="pdf") as fitz_trans:
        full_trans_text = "\n".join(p.get_text("text") for p in fitz_trans).replace("\xa0", " ")
        assert "Sección 1" in full_trans_text
        assert "Cuota mensual" in full_trans_text
        assert "Original Page 2" in full_trans_text
        assert "Original English paragraph one" not in full_trans_text
        assert "DocuMate AI ? " not in full_trans_text

    # 2. Bilingual Letter PDF generation with custom safe filename
    res_bi = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers,
        json={
            "translation": translation_payload,
            "output_format": "bilingual",
            "page_size": "letter",
            "font_size": "compact",
            "output_filename": "custom_bilingual_agreement.pdf",
        },
    )
    assert res_bi.status_code == 201
    b_body = res_bi.json()
    assert b_body["output_format"] == "bilingual"
    assert b_body["document"]["original_filename"] == "custom_bilingual_agreement.pdf"
    dl_bi = pdf_export_client.get(b_body["download_url"], headers=headers)
    assert dl_bi.status_code == 200
    with pymupdf.open(stream=dl_bi.content, filetype="pdf") as fitz_bi:
        assert abs(fitz_bi[0].rect.width - 612) < 1.0
        full_bi_text = "\n".join(p.get_text("text") for p in fitz_bi).replace("\xa0", " ")
        assert "Original English paragraph one" in full_bi_text
        assert "Obligación de confidencialidad" in full_bi_text

    # Original file remains untouched on storage
    stored_src = next(tmp_path.rglob(f"{source_doc['id']}.pdf"))
    assert hashlib.sha256(stored_src.read_bytes()).hexdigest() == original_sha


def test_long_paragraph_overflow_produces_multipage_readable_output(
    pdf_export_client: TestClient,
) -> None:
    headers = _auth_headers(pdf_export_client, "overflow@example.com")
    source_doc = _upload_pdf(pdf_export_client, headers, "dense.pdf", _build_pdf_with_pages(1))

    long_para = " ".join(
        f"Clause sentence {i}: Comprehensive regulatory compliance requirement preserved cleanly."
        for i in range(1, 145)
    )
    long_end_marker = "FINAL_SENTENCE_END_MARKER_9981"
    payload = _make_translation_payload(
        document_id=source_doc["id"],
        filename="dense.pdf",
        pages=[
            {
                "page_number": 1,
                "extraction_source": "digital_text",
                "original_text": "Dense English legal schedule.",
                "translated_text": f"{long_para}\n\n{long_end_marker}",
                "source_direction": "ltr",
                "target_direction": "ltr",
                "contains_rtl": False,
                "mixed_direction": False,
                "detected_scripts": ["Latin"],
                "is_complete": True,
            }
        ],
    )

    res = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers,
        json={"translation": payload, "output_format": "translated_only", "font_size": "large"},
    )
    assert res.status_code == 201
    body = res.json()
    assert body["generated_pages_count"] >= 2

    dl = pdf_export_client.get(body["download_url"], headers=headers)
    with pymupdf.open(stream=dl.content, filetype="pdf") as fitz_doc:
        assert len(fitz_doc) >= 2
        assert _pixmap_has_dark_ink(fitz_doc[0])
        assert _pixmap_has_dark_ink(fitz_doc[-1])
        last_page_text = fitz_doc[-1].get_text("text")
        assert long_end_marker in last_page_text


def test_multilingual_unicode_rtl_cjk_indic_rendering_and_font_checks(
    pdf_export_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = _auth_headers(pdf_export_client, "scripts@example.com")
    source_doc = _upload_pdf(pdf_export_client, headers, "global.pdf", _build_pdf_with_pages(1))

    script_cases = [
        ("fr", "French", "Français", "Latin", "latin", "fr", False, False, "Français: Résumé détaillé & naïve façade § 12."),
        ("ru", "Russian", "Русский", "Cyrillic", "cyrillic", "ru", False, False, "Русский: «Привет мир» — Соглашение № 5."),
        ("ar", "Arabic", "العربية", "Arabic", "arabic", "ar", True, True, "العربية: اتفاقية خدمات قانونية رسمية — لا للتحريف."),
        ("hi", "Hindi", "हिन्दी", "Devanagari", "devanagari", "hi", False, True, "हिन्दी: यह एक आधिकारिक कानूनी समझौता है।"),
        ("ta", "Tamil", "தமிழ்", "Tamil", "tamil", "ta", False, True, "தமிழ்: வணக்கம் — இது அதிகாரப்பூர்வ ஒப்பந்தம்."),
        ("zh-CN", "Simplified Chinese", "简体中文", "Han (Simplified)", "han", "zh-Hans", False, True, "简体中文：本协议自2027年1月1日起生效。"),
        ("zh-TW", "Traditional Chinese", "繁體中文", "Han (Traditional)", "han", "zh-Hant", False, True, "繁體中文：本協議自2027年1月1日起生效。"),
        ("ja", "Japanese", "日本語", "Japanese (Kanji, Hiragana, Katakana)", "japanese", "ja", False, True, "日本語：本契約書は2027年1月1日に発効します。"),
        ("ko", "Korean", "한국어", "Hangul", "korean", "ko", False, True, "한국어: 본 계약서는 2027년 1월 1일부터 효력이 발생합니다."),
    ]

    for code, ename, nname, script, fam, bcp, rtl, compact, sample_txt in script_cases:
        payload = _make_translation_payload(
            document_id=source_doc["id"],
            filename="global.pdf",
            target_code=code,
            target_name=ename,
            target_native=nname,
            target_script=script,
            target_family=fam,
            bcp47=bcp,
            rtl=rtl,
            compact=compact,
            pages=[
                {
                    "page_number": 1,
                    "extraction_source": "digital_text",
                    "original_text": "Global clause text.",
                    "translated_text": sample_txt,
                    "source_direction": "ltr",
                    "target_direction": "rtl" if rtl else "ltr",
                    "contains_rtl": rtl,
                    "mixed_direction": False,
                    "detected_scripts": [script.split()[0]],
                    "is_complete": True,
                }
            ],
        )
        res = pdf_export_client.post(
            "/api/v1/ai-translation/generate-pdf",
            headers=headers,
            json={"translation": payload, "output_format": "translated_only"},
        )
        assert res.status_code == 201, f"Failed for {code}: {res.text}"
        body = res.json()
        assert len(body["fonts_used"]) >= 1

        dl = pdf_export_client.get(body["download_url"], headers=headers)
        with pymupdf.open(stream=dl.content, filetype="pdf") as pdf_doc:
            # Visual rendering check: confirms glyphs visibly rendered on page pixels
            assert _pixmap_has_dark_ink(pdf_doc[0]), f"Blank page raster for {code}"
            extracted = pdf_doc[0].get_text("text").replace("\xa0", " ")
            assert "\ufffd" not in extracted
            assert "Ǆ" not in extracted  # Confirms Arabic ligature 'لا' did not corrupt to Droid fallback
            if code in {"fr", "ru", "zh-CN", "zh-TW", "ja", "ko"}:
                snippet = sample_txt.split("：")[-1].split(": ")[-1][:6]
                assert snippet in extracted

    # Missing host Unicode font for Arabic/Devanagari raises clear 422 instead of corrupt glyphs
    monkeypatch.setattr(
        translated_pdf_service,
        "_discover_host_fonts",
        lambda: translated_pdf_service.ResolvedFontCatalog(entries={}, directories=()),
    )
    arabic_payload = _make_translation_payload(
        document_id=source_doc["id"],
        target_code="ar",
        target_name="Arabic",
        target_native="العربية",
        target_script="Arabic",
        target_family="arabic",
        bcp47="ar",
        rtl=True,
        compact=True,
        pages=[
            {
                "page_number": 1,
                "extraction_source": "digital_text",
                "original_text": "Contract text.",
                "translated_text": "اتفاقية قانونية",
                "source_direction": "ltr",
                "target_direction": "rtl",
                "contains_rtl": True,
                "mixed_direction": False,
                "detected_scripts": ["Arabic"],
                "is_complete": True,
            }
        ],
    )
    no_font_res = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers,
        json={"translation": arabic_payload},
    )
    assert no_font_res.status_code == 422
    assert "arabic" in no_font_res.json()["detail"].lower()


def test_validation_ownership_filename_sanitization_and_db_cleanup(
    pdf_export_client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers_a = _auth_headers(pdf_export_client, "ownera@example.com")
    headers_b = _auth_headers(pdf_export_client, "ownerb@example.com")
    doc_a = _upload_pdf(pdf_export_client, headers_a, "private.pdf", _build_pdf_with_pages(2))

    # 1. Unauthenticated access rejected (clear TestClient cookie jar first)
    pdf_export_client.cookies.clear()
    valid_payload = _make_translation_payload(
        document_id=doc_a["id"],
        pages=[
            {
                "page_number": 1,
                "extraction_source": "digital_text",
                "original_text": "Original one.",
                "translated_text": "Traducción uno.",
                "is_complete": True,
            }
        ],
    )
    assert (
        pdf_export_client.post(
            "/api/v1/ai-translation/generate-pdf", json={"translation": valid_payload}
        ).status_code
        == 401
    )

    # 2. Cross-user ownership enforced
    assert (
        pdf_export_client.post(
            "/api/v1/ai-translation/generate-pdf",
            headers=headers_b,
            json={"translation": valid_payload},
        ).status_code
        == 404
    )

    # 3. Empty translation payload rejected cleanly
    empty_payload = _make_translation_payload(
        document_id=doc_a["id"],
        pages=[
            {
                "page_number": 1,
                "extraction_source": "empty",
                "original_text": "",
                "translated_text": "   ",
                "is_complete": False,
            }
        ],
    )
    assert (
        pdf_export_client.post(
            "/api/v1/ai-translation/generate-pdf",
            headers=headers_a,
            json={"translation": empty_payload},
        ).status_code
        == 422
    )

    # 4. Page reference exceeding actual PDF page count rejected
    bad_page_payload = _make_translation_payload(
        document_id=doc_a["id"],
        pages=[
            {
                "page_number": 5,
                "extraction_source": "digital_text",
                "original_text": "Fake page 5.",
                "translated_text": "Página falsa 5.",
                "is_complete": True,
            }
        ],
    )
    bad_page_payload["total_document_pages"] = 10
    bad_page_res = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers_a,
        json={"translation": bad_page_payload},
    )
    assert bad_page_res.status_code == 400
    assert "exceeds source pdf page count" in bad_page_res.json()["detail"].lower()

    # 5. Path-traversal output filename rejected safely
    traversal_res = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers_a,
        json={"translation": valid_payload, "output_filename": "../escape.pdf"},
    )
    assert traversal_res.status_code == 400
    assert "unsafe output filename" in traversal_res.json()["detail"].lower()

    # 6. DB persistence failure cleans up newly written PDF without orphan files
    def _fail_db_create(*args, **kwargs):
        raise SQLAlchemyError("Simulated DB commit failure")

    monkeypatch.setattr(DocumentRepository, "create", _fail_db_create)
    fail_res = pdf_export_client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers_a,
        json={"translation": valid_payload},
    )
    assert fail_res.status_code == 500
    assert len(list(tmp_path.rglob("*.pdf"))) == 1  # Only doc_a source PDF remains
