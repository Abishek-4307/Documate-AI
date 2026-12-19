"""Focused integration and unit tests for Phase 10 OCR & Document Scanning."""

from collections.abc import Generator
import hashlib
import io
import logging
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image
import pymupdf
from pypdf import PdfReader, PdfWriter
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from main import app

TEST_SECRET_KEY = "test-only-ocr-secret-do-not-use-in-production-123456"


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=test_engine,
    )
    Base.metadata.create_all(bind=test_engine)

    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


@pytest.fixture
def ocr_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "OCR Tester",
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": pw},
    )
    token = login.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _upload_pdf(
    client: TestClient,
    headers: dict[str, str],
    filename: str,
    raw_bytes: bytes,
) -> dict:
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw_bytes, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def _render_text_image_bytes(
    lines: list[str],
    *,
    fmt: str = "PNG",
    width: int = 440,
    height: int = 200,
    rgba_transparent: bool = False,
) -> bytes:
    """Create a crisp synthetic raster image containing clear printed text."""
    src_doc = pymupdf.open()
    try:
        page = src_doc.new_page(width=width, height=height)
        y = 70
        for line in lines:
            page.insert_text((32, y), line, fontsize=22)
            y += 50
        pix = page.get_pixmap(dpi=200, alpha=False)
    finally:
        src_doc.close()

    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    if rgba_transparent and fmt.upper() == "PNG":
        rgba = img.convert("RGBA")
        # Make white background transparent to verify alpha compositing onto white
        raw_rgba = (
            rgba.get_flattened_data()
            if hasattr(rgba, "get_flattened_data")
            else rgba.getdata()
        )
        pixels = [
            (r, g, b, 0 if (r > 240 and g > 240 and b > 240) else 255)
            for (r, g, b, _) in raw_rgba
        ]
        rgba.putdata(pixels)
        out = io.BytesIO()
        rgba.save(out, format="PNG")
        return out.getvalue()

    out = io.BytesIO()
    img.save(out, format=fmt)
    return out.getvalue()


def _make_scanned_page_pdf_bytes(
    pages_lines: list[list[str] | None],
    *,
    rotation: int = 0,
    include_digital_page_index: int | None = None,
    digital_text: str = "Embedded Digital Contract Clause With Exact Searchable Words",
) -> bytes:
    """Create an image-only scanned PDF (or mixed digital + scanned PDF) with optional empty/rotated pages."""
    out_doc = pymupdf.open()
    try:
        for idx, lines in enumerate(pages_lines):
            if include_digital_page_index is not None and idx == include_digital_page_index:
                dp = out_doc.new_page(width=440, height=220)
                dp.insert_text((36, 90), digital_text, fontsize=14)
                continue

            if lines is None:
                # Blank/empty page
                out_doc.new_page(width=440, height=220)
                continue

            img_bytes = _render_text_image_bytes(lines, fmt="PNG", width=440, height=220)
            if rotation in (90, 180, 270):
                with Image.open(io.BytesIO(img_bytes)) as im:
                    # Pillow.rotate(+) is CCW, cancelling PDF /Rotate(+) CW so final visual page is upright
                    rot_im = im.rotate(rotation, expand=True)
                    buf = io.BytesIO()
                    rot_im.save(buf, format="PNG")
                    img_bytes = buf.getvalue()
                w, h = (220, 440) if rotation in (90, 270) else (440, 220)
            else:
                w, h = (440, 220)

            page = out_doc.new_page(width=w, height=h)
            page.insert_image(page.rect, stream=img_bytes)
            if rotation:
                page.set_rotation(rotation)
        return out_doc.tobytes(deflate=True)
    finally:
        out_doc.close()


def test_ocr_capabilities_and_language_validation(ocr_client: TestClient) -> None:
    """Verify engine discovery, supported languages, alias normalization, and missing language rejection."""
    # Unauthenticated capabilities rejected
    assert ocr_client.get("/api/v1/ocr/capabilities").status_code == 401

    headers = _auth_headers(ocr_client, "ocr_caps@example.com")

    caps_resp = ocr_client.get("/api/v1/ocr/capabilities", headers=headers)
    assert caps_resp.status_code == 200
    caps = caps_resp.json()
    assert caps["ocr_available"] is True
    assert caps["rapidocr_available"] is True
    assert any(lang["code"] == "eng" and lang["installed"] for lang in caps["available_languages"])
    assert "webp" in caps["supported_image_formats"]

    # Unsupported / missing language ('hin' / 'tam' / combined when Tesseract absent) cleanly rejected
    img_bytes = _render_text_image_bytes(["Hello Capabilities"])
    for bad_lang in ("hin", "tam", "eng+hin", "xyz"):
        r = ocr_client.post(
            "/api/v1/ocr/image",
            headers=headers,
            data={"language": bad_lang},
            files={"file": ("sample.png", img_bytes, "image/png")},
        )
        assert r.status_code == 400
        assert "unavailable" in r.json()["detail"].lower()

    # Verify Tesseract multi-language dispatch path when Tesseract + traineddata are present
    with (
        patch("app.services.ocr_service.find_tesseract_binary", return_value="tesseract"),
        patch(
            "app.services.ocr_service.get_tesseract_languages",
            return_value={"eng", "hin"},
        ),
        patch(
            "app.services.ocr_service.pytesseract.image_to_data",
            return_value={
                "text": ["Combined", "OCR"],
                "block_num": [1, 1],
                "par_num": [1, 1],
                "line_num": [1, 1],
                "conf": ["95", "92"],
                "left": [10, 80],
                "top": [20, 20],
                "width": [60, 40],
                "height": [24, 24],
            },
        ),
    ):
        combo_resp = ocr_client.post(
            "/api/v1/ocr/image",
            headers=headers,
            data={"language": "eng+hin"},
            files={"file": ("combo.png", img_bytes, "image/png")},
        )
        assert combo_resp.status_code == 200
        assert combo_resp.json()["engine_used"] == "tesseract"
        assert combo_resp.json()["language"] == "eng+hin"
        assert "Combined OCR" in combo_resp.json()["text"]


@pytest.mark.parametrize(
    ("fmt", "ext", "mime"),
    [
        ("PNG", ".png", "image/png"),
        ("JPEG", ".jpg", "image/jpeg"),
        ("TIFF", ".tiff", "image/tiff"),
        ("BMP", ".bmp", "image/bmp"),
        ("WEBP", ".webp", "image/webp"),
    ],
)
def test_genuine_image_ocr_accuracy_across_all_supported_formats(
    ocr_client: TestClient,
    caplog: pytest.LogCaptureFixture,
    fmt: str,
    ext: str,
    mime: str,
) -> None:
    """Run real RapidOCR extraction across PNG, JPG, TIFF, BMP, WEBP and verify accuracy + no text logging."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(ocr_client, f"ocr_img_{fmt.lower()}@example.com")
    secret_marker = "CONFIDENTIAL_DOC_9021"
    img_bytes = _render_text_image_bytes(
        ["DocuMate Scan Test", secret_marker],
        fmt=fmt,
    )

    resp = ocr_client.post(
        "/api/v1/ocr/image",
        headers=headers,
        data={"language": "en", "preprocess": "true", "enhance_contrast": "false"},
        files={"file": (f"scan{ext}", img_bytes, mime)},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["engine_used"] == "rapidocr"
    assert body["language"] == "eng"
    assert body["line_count"] >= 2
    assert "DocuMate" in body["text"]
    assert "9021" in body["text"]
    assert body["average_confidence"] is None or body["average_confidence"] > 0.5

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert secret_marker not in log_blob


def test_image_ocr_transparent_png_and_preprocessing_options(
    ocr_client: TestClient,
) -> None:
    """Verify transparent RGBA PNG compositing and optional deskew/contrast/denoise pipeline."""
    headers = _auth_headers(ocr_client, "ocr_rgba@example.com")
    rgba_bytes = _render_text_image_bytes(
        ["Transparent Scan OK"],
        fmt="PNG",
        rgba_transparent=True,
    )

    resp = ocr_client.post(
        "/api/v1/ocr/image",
        headers=headers,
        data={
            "language": "eng",
            "preprocess": "true",
            "deskew": "true",
            "enhance_contrast": "true",
            "denoise": "true",
        },
        files={"file": ("alpha.png", rgba_bytes, "image/png")},
    )
    assert resp.status_code == 200
    assert "Transparent" in resp.json()["text"]


def test_scanned_multipage_mixed_pdf_ocr_and_direct_upload(
    ocr_client: TestClient,
) -> None:
    """Verify scanned multi-page, mixed digital/scanned, empty-page, forced OCR, and direct PDF upload."""
    headers = _auth_headers(ocr_client, "ocr_pdf@example.com")
    digital_phrase = "Embedded Digital Contract Clause With Exact Searchable Words"
    mixed_pdf = _make_scanned_page_pdf_bytes(
        [
            ["Scanned Page One", "Invoice 2026"],
            ["Placeholder Digital"],  # replaced below by index=1
            None,  # empty blank page 3
        ],
        include_digital_page_index=1,
        digital_text=digital_phrase,
    )
    src_sha256 = hashlib.sha256(mixed_pdf).hexdigest()
    doc = _upload_pdf(ocr_client, headers, "mixed_scan.pdf", mixed_pdf)

    # Default automatic mode: page 1 OCRed, page 2 digital text preserved, page 3 empty
    auto_resp = ocr_client.post(
        "/api/v1/ocr/pdf",
        headers=headers,
        json={"document_id": doc["id"], "language": "eng", "force_ocr": False, "dpi": 200},
    )
    assert auto_resp.status_code == 200
    auto_data = auto_resp.json()
    assert auto_data["total_pages"] == 3
    assert auto_data["pages_processed"] == 3
    assert auto_data["ocr_pages_count"] == 1
    assert auto_data["digital_pages_count"] == 1
    assert auto_data["empty_pages_count"] == 1

    p1, p2, p3 = auto_data["pages"]
    assert p1["source"] == "ocr" and p1["ocr_applied"] is True
    assert "Invoice 2026" in p1["text"]
    assert p2["source"] == "digital_text" and p2["ocr_applied"] is False
    assert digital_phrase in p2["text"]
    assert p3["source"] == "empty" and p3["ocr_applied"] is False

    # Force OCR processes page 2 visually too, and page_ranges filters subset cleanly
    force_resp = ocr_client.post(
        "/api/v1/ocr/pdf",
        headers=headers,
        json={
            "document_id": doc["id"],
            "language": "eng",
            "force_ocr": True,
            "page_ranges": "1-2",
        },
    )
    assert force_resp.status_code == 200
    f_data = force_resp.json()
    assert f_data["pages_processed"] == 2
    assert f_data["ocr_pages_count"] == 2
    assert f_data["pages"][1]["ocr_applied"] is True

    # Direct multipart PDF upload OCR
    up_resp = ocr_client.post(
        "/api/v1/ocr/pdf/upload",
        headers=headers,
        data={"language": "eng", "force_ocr": "false"},
        files={"file": ("direct_scan.pdf", mixed_pdf, "application/pdf")},
    )
    assert up_resp.status_code == 200
    assert up_resp.json()["document_id"] is None
    assert "Invoice 2026" in up_resp.json()["full_text"]

    # Original stored PDF must remain byte-for-byte unchanged
    orig_dl = ocr_client.get(f"/api/v1/documents/{doc['id']}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha256


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_searchable_pdf_generation_and_text_extractability_including_rotated_pages(
    ocr_client: TestClient,
    rotation: int,
) -> None:
    """Verify generated searchable PDFs preserve visual dimensions/originals and expose real OCR text."""
    headers = _auth_headers(ocr_client, f"ocr_search_{rotation}@example.com")
    scan_pdf = _make_scanned_page_pdf_bytes(
        [["Searchable Contract", "Clause Alpha 77"]],
        rotation=rotation,
    )
    # Confirm zero text before searchable PDF generation
    with pymupdf.open(stream=scan_pdf, filetype="pdf") as before_doc:
        assert before_doc[0].get_text().strip() == ""

    src_sha256 = hashlib.sha256(scan_pdf).hexdigest()
    src_doc = _upload_pdf(ocr_client, headers, f"scan_{rotation}.pdf", scan_pdf)

    gen_resp = ocr_client.post(
        "/api/v1/ocr/searchable-pdf",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "language": "eng",
            "dpi": 200,
            "output_filename": f"scan_{rotation}_searchable.pdf",
        },
    )
    assert gen_resp.status_code == 201
    gen_data = gen_resp.json()
    assert gen_data["document_id"] != src_doc["id"]
    assert gen_data["searchable_filename"] == f"scan_{rotation}_searchable.pdf"
    assert gen_data["pages_ocr_applied"] == 1
    assert gen_data["extracted_chars_added"] > 10

    # Download searchable PDF and verify genuine text extraction & search
    dl = ocr_client.get(
        f"/api/v1/documents/{gen_data['document_id']}/download", headers=headers
    )
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-")

    with pymupdf.open(stream=dl.content, filetype="pdf") as out_doc:
        assert len(out_doc) == 1
        assert out_doc[0].rotation == rotation
        extracted = out_doc[0].get_text()
        assert "Searchable Contract" in extracted
        assert "Clause Alpha 77" in extracted
        assert len(out_doc[0].search_for("Alpha")) >= 1

    # Original file untouched
    orig_dl = ocr_client.get(f"/api/v1/documents/{src_doc['id']}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha256


def test_ocr_security_validation_limits_ownership_and_cleanup(
    ocr_client: TestClient,
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Enforce auth, ownership isolation, corrupt/encrypted PDFs, file/page/dimension limits, and DB failure cleanup."""
    owner_headers = _auth_headers(ocr_client, "ocr_owner@example.com")
    other_headers = _auth_headers(ocr_client, "ocr_other@example.com")

    scan_pdf = _make_scanned_page_pdf_bytes([["Secure OCR Page"]])
    src_doc = _upload_pdf(ocr_client, owner_headers, "owner_scan.pdf", scan_pdf)
    img_bytes = _render_text_image_bytes(["Auth Check"])

    # 1. Unauthenticated requests -> 401 (clear TestClient cookie jar from login helper)
    ocr_client.cookies.clear()
    assert ocr_client.post("/api/v1/ocr/pdf", json={"document_id": src_doc["id"]}).status_code == 401
    assert (
        ocr_client.post("/api/v1/ocr/searchable-pdf", json={"document_id": src_doc["id"]}).status_code
        == 401
    )
    assert (
        ocr_client.post(
            "/api/v1/ocr/image", files={"file": ("a.png", img_bytes, "image/png")}
        ).status_code
        == 401
    )
    assert (
        ocr_client.post(
            "/api/v1/ocr/pdf/upload", files={"file": ("a.pdf", scan_pdf, "application/pdf")}
        ).status_code
        == 401
    )

    # 2. Cross-user ownership isolation -> 404
    assert (
        ocr_client.post(
            "/api/v1/ocr/pdf", headers=other_headers, json={"document_id": src_doc["id"]}
        ).status_code
        == 404
    )
    assert (
        ocr_client.post(
            "/api/v1/ocr/searchable-pdf",
            headers=other_headers,
            json={"document_id": src_doc["id"]},
        ).status_code
        == 404
    )

    # 3. Corrupt / encrypted / fake PDF & invalid / traversal image rejection -> 400
    assert (
        ocr_client.post(
            "/api/v1/ocr/pdf/upload",
            headers=owner_headers,
            files={"file": ("corrupt.pdf", b"%PDF-1.7-not-valid", "application/pdf")},
        ).status_code
        == 400
    )

    enc_writer = PdfWriter()
    enc_writer.append(PdfReader(io.BytesIO(scan_pdf)))
    enc_writer.encrypt("User!1", "Owner!2", algorithm="AES-256")
    enc_buf = io.BytesIO()
    enc_writer.write(enc_buf)
    assert (
        ocr_client.post(
            "/api/v1/ocr/pdf/upload",
            headers=owner_headers,
            files={"file": ("locked.pdf", enc_buf.getvalue(), "application/pdf")},
        ).status_code
        == 400
    )

    assert (
        ocr_client.post(
            "/api/v1/ocr/image",
            headers=owner_headers,
            files={"file": ("fake.png", b"plain-text-not-png", "image/png")},
        ).status_code
        == 400
    )
    assert (
        ocr_client.post(
            "/api/v1/ocr/image",
            headers=owner_headers,
            files={"file": ("../../evil.png", img_bytes, "image/png")},
        ).status_code
        == 400
    )

    # 4. Page-count limit, upload-size limit, and image dimension limit enforced
    monkeypatch.setattr(settings, "MAX_PDF_PAGES", 1)
    two_page_pdf = _make_scanned_page_pdf_bytes([["Page 1"], ["Page 2"]])
    assert (
        ocr_client.post(
            "/api/v1/ocr/pdf/upload",
            headers=owner_headers,
            files={"file": ("two.pdf", two_page_pdf, "application/pdf")},
        ).status_code
        == 400
    )
    monkeypatch.setattr(settings, "MAX_PDF_PAGES", 500)

    monkeypatch.setattr(settings, "OCR_MAX_IMAGE_DIMENSION", 100)
    assert (
        ocr_client.post(
            "/api/v1/ocr/image",
            headers=owner_headers,
            files={"file": ("wide.png", img_bytes, "image/png")},
        ).status_code
        == 413
    )
    monkeypatch.setattr(settings, "OCR_MAX_IMAGE_DIMENSION", 10000)

    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    oversized_bytes = b"0" * (1024 * 1024 + 64)
    assert (
        ocr_client.post(
            "/api/v1/ocr/image",
            headers=owner_headers,
            files={"file": ("huge.png", oversized_bytes, "image/png")},
        ).status_code
        == 413
    )
    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 25)

    # 5. Database failure during searchable PDF save cleans up generated file
    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB error"),
    ):
        db_fail = ocr_client.post(
            "/api/v1/ocr/searchable-pdf",
            headers=owner_headers,
            json={"document_id": src_doc["id"]},
        )
    assert db_fail.status_code == 500
    assert {p.resolve() for p in tmp_path.rglob("*") if p.is_file()} == files_before
    assert db_session.query(Document).count() == 1
    assert list(tmp_path.rglob("*.tmp")) == []
