"""Comprehensive backend tests for Advanced PDF Editor Step 2: genuine existing-text editing."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path
from unittest.mock import patch
import uuid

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
from app.services.pdf_text_replacement_service import pdf_text_edit_rate_limiter
from main import app

TEST_SECRET_KEY = "unit-test-step2-existing-text-editing-secret-32chars"


def _make_png_bytes(width: int = 80, height: int = 50, color: tuple[int, int, int] = (37, 99, 235)) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_rich_multipage_fixture_pdf() -> bytes:
    """Create a 4-page fixture PDF covering mixed inline spans, tight lines, images, vectors, rotated & scanned pages."""
    doc = pymupdf.open()

    # Page 1: vector frame + background image + multi-span inline line + tightly stacked line + repeated words
    p1 = doc.new_page(width=595, height=842)
    shape = p1.new_shape()
    shape.draw_rect(pymupdf.Rect(40, 40, 550, 260))
    shape.finish(color=(0.15, 0.35, 0.75), width=1.5)
    shape.commit()
    p1.insert_image(pymupdf.Rect(430, 55, 530, 125), stream=_make_png_bytes())

    p1.insert_text((50, 80), "Alpha ", fontsize=14, fontname="helv", color=(0, 0, 0))
    w_a = pymupdf.Font("helv").text_length("Alpha ", 14)
    p1.insert_text((50 + w_a, 80), "TargetWord", fontsize=14, fontname="hebo", color=(0.86, 0.15, 0.15))
    w_t = pymupdf.Font("hebo").text_length("TargetWord", 14)
    p1.insert_text((50 + w_a + w_t, 80), " Omega", fontsize=14, fontname="helv", color=(0, 0, 0))
    # Tightly stacked next line (16pt spacing) directly below
    p1.insert_text((50, 96), "SecondLineText", fontsize=14, fontname="heit", color=(0.05, 0.25, 0.8))

    # Repeated words on the same span & page
    p1.insert_text((50, 150), "Invoice duplicate item and duplicate footer", fontsize=13, fontname="tiro")
    p1.insert_text((50, 200), "BlockLineOne", fontsize=12, fontname="cour", color=(0.1, 0.4, 0.2))
    p1.insert_text((50, 218), "BlockLineTwo", fontsize=12, fontname="cour", color=(0.1, 0.4, 0.2))

    # Inline rotated text (90 deg)
    p1.insert_text((320, 420), "SideLabel90", fontsize=13, fontname="helv", rotate=90)
    p1.insert_text((50, 500), "StandaloneShort", fontsize=14, fontname="helv")

    # Page 2: Rotated page (Rotate=90 -> visual 600x400)
    p2 = doc.new_page(width=400, height=600)
    p2.set_rotation(90)
    p2.insert_text((80, 100), "KeepTop", fontsize=14, fontname="helv")
    p2.insert_text((80, 140), "RotateTargetPhrase", fontsize=14, fontname="hebo", color=(0.2, 0.2, 0.7))
    p2.insert_text((80, 180), "KeepBottom", fontsize=14, fontname="helv")

    # Page 3: Completely blank page
    doc.new_page(width=595, height=842)

    # Page 4: Scanned image-only page (zero extractable text)
    p4 = doc.new_page(width=595, height=842)
    p4.insert_image(pymupdf.Rect(50, 50, 500, 400), stream=_make_png_bytes(200, 150, (200, 200, 200)))

    return doc.tobytes(deflate=True)


def _make_encrypted_pdf_bytes() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=400)
    writer.encrypt("secret123")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture
def step2_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    pdf_text_edit_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    pdf_text_edit_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pwd = "Step2StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Step2 Tester",
            "email": email,
            "password": pwd,
            "confirm_password": pwd,
        },
    )
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str, raw: bytes) -> dict:
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def _flatten_spans(extracted_payload: dict) -> list[dict]:
    return [
        sp
        for blk in extracted_payload["blocks"]
        for ln in blk["lines"]
        for sp in ln["spans"]
    ]


def test_text_extraction_styles_rotated_empty_and_scanned_pages(
    step2_client: TestClient,
) -> None:
    """Extraction exposes span IDs, fonts, bold/italic, colors, chars, rotated/empty/scanned states."""
    headers = _auth_headers(step2_client, "extract@example.com")
    doc = _upload_pdf(step2_client, headers, "fixture.pdf", _make_rich_multipage_fixture_pdf())

    # Page 1 with char positions
    r1 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/text?include_chars=true",
        headers=headers,
    )
    assert r1.status_code == 200
    p1 = r1.json()
    assert p1["has_extractable_text"] is True
    assert p1["is_likely_scanned"] is False
    spans1 = _flatten_spans(p1)

    target_sp = next(s for s in spans1 if s["text"] == "TargetWord")
    assert target_sp["style"]["bold"] is True
    assert target_sp["style"]["italic"] is False
    assert target_sp["style"]["font_family_resolved"] == "liberation_sans"
    assert target_sp["style"]["color"] == "#db2626" or target_sp["style"]["color"].startswith("#d")
    assert len(target_sp["chars"]) == len("TargetWord")

    italic_sp = next(s for s in spans1 if s["text"] == "SecondLineText")
    assert italic_sp["style"]["italic"] is True

    cour_sp = next(s for s in spans1 if s["text"] == "BlockLineOne")
    assert cour_sp["style"]["font_family_resolved"] == "liberation_mono"

    rot_sp = next(s for s in spans1 if s["text"] == "SideLabel90")
    assert rot_sp["text_angle_deg"] == pytest.approx(90.0, abs=0.5)

    # Page 2 rotated 90 deg
    r2 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/2/text",
        headers=headers,
    )
    assert r2.status_code == 200
    p2 = r2.json()
    assert p2["page_rotation"] == 90
    assert p2["page_width_pt"] == pytest.approx(600.0, abs=1.0)
    assert any(s["text"] == "RotateTargetPhrase" for s in _flatten_spans(p2))

    # Page 3 empty blank page
    r3 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/3/text",
        headers=headers,
    )
    assert r3.status_code == 200
    assert r3.json()["has_extractable_text"] is False
    assert r3.json()["is_likely_scanned"] is False

    # Page 4 scanned image-only page
    r4 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/4/text",
        headers=headers,
    )
    assert r4.status_code == 200
    assert r4.json()["has_extractable_text"] is False
    assert r4.json()["is_likely_scanned"] is True


def test_target_resolution_unique_ambiguous_wrong_page_and_bounds(
    step2_client: TestClient,
) -> None:
    """Resolve supports span_id, selection_box, rejects ambiguity, wrong page, bad coords, and stale text."""
    headers = _auth_headers(step2_client, "resolve@example.com")
    doc = _upload_pdf(step2_client, headers, "fixture.pdf", _make_rich_multipage_fixture_pdf())

    p1 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/text?include_chars=true",
        headers=headers,
    ).json()
    spans1 = _flatten_spans(p1)
    dup_sp = next(s for s in spans1 if "duplicate" in s["text"])
    target_sp = next(s for s in spans1 if s["text"] == "TargetWord")

    # 1. Valid span_id resolution
    res_span = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={"page_number": 1, "span_id": target_sp["span_id"]},
    )
    assert res_span.status_code == 200
    assert res_span.json()["resolved_text"] == "TargetWord"
    assert res_span.json()["matched_span_ids"] == [target_sp["span_id"]]

    # 2. Valid tight selection_box resolution without span_id
    res_box = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "selection_box": target_sp["bbox"],
        },
    )
    assert res_box.status_code == 200
    assert "TargetWord" in res_box.json()["resolved_text"]

    # 3. Repeated identical substring ("duplicate" occurs twice in dup_sp) without char_start/box -> 422 ambiguous
    res_ambig = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "span_id": dup_sp["span_id"],
            "selected_text": "duplicate",
        },
    )
    assert res_ambig.status_code == 422

    # 4. Disambiguate second "duplicate" using exact char_start/char_end slice
    second_idx = dup_sp["text"].rfind("duplicate")
    res_slice = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "span_id": dup_sp["span_id"],
            "char_start": second_idx,
            "char_end": second_idx + len("duplicate"),
            "expected_original_text": "duplicate",
        },
    )
    assert res_slice.status_code == 200
    assert res_slice.json()["resolved_text"] == "duplicate"

    # 5. Stale expected_original_text mismatch -> 409 Conflict
    res_stale = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "span_id": target_sp["span_id"],
            "expected_original_text": "DifferentText",
        },
    )
    assert res_stale.status_code == 409

    # 6. Wrong page number for Page 1 span -> 404
    res_wrong_page = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={"page_number": 2, "span_id": target_sp["span_id"]},
    )
    assert res_wrong_page.status_code == 404

    # 7. Invalid coordinates (> 1.0) -> 422 schema validation
    res_bad_coords = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "selection_box": {"x": 0.9, "y": 0.1, "width": 0.5, "height": 0.1},
        },
    )
    assert res_bad_coords.status_code == 422


def test_genuine_replacement_inline_multiline_rotated_preserves_neighbors_graphics_images_and_original(
    step2_client: TestClient,
) -> None:
    """Genuine replacement deletes old text permanently, reinserts styled PDF text, and preserves neighbors/images/vectors/pages."""
    headers = _auth_headers(step2_client, "replace@example.com")
    src_bytes = _make_rich_multipage_fixture_pdf()
    src_sha = hashlib.sha256(src_bytes).hexdigest()
    doc = _upload_pdf(step2_client, headers, "contract.pdf", src_bytes)

    p1 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/text",
        headers=headers,
    ).json()
    p2 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/2/text",
        headers=headers,
    ).json()
    spans1 = _flatten_spans(p1)
    spans2 = _flatten_spans(p2)

    target_word_sp = next(s for s in spans1 if s["text"] == "TargetWord")
    dup_sp = next(s for s in spans1 if "duplicate" in s["text"])
    blk1 = next(s for s in spans1 if s["text"] == "BlockLineOne")
    blk2 = next(s for s in spans1 if s["text"] == "BlockLineTwo")
    rot90_sp = next(s for s in spans1 if s["text"] == "SideLabel90")
    standalone_sp = next(s for s in spans1 if s["text"] == "StandaloneShort")
    p2_rot_sp = next(s for s in spans2 if s["text"] == "RotateTargetPhrase")

    second_dup_idx = dup_sp["text"].rfind("duplicate")

    resp = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/replace",
        headers=headers,
        json={
            "output_filename": "contract_text_updated",
            "replacements": [
                # 1. Shorter inline word replacement right next to Alpha, Omega, and tightly stacked SecondLineText
                {
                    "target": {"page_number": 1, "span_id": target_word_sp["span_id"]},
                    "replacement_text": "Edited",
                },
                # 2. Replace ONLY second occurrence of "duplicate" inside single Times span with "final"
                {
                    "target": {
                        "page_number": 1,
                        "span_id": dup_sp["span_id"],
                        "char_start": second_dup_idx,
                        "char_end": second_dup_idx + len("duplicate"),
                    },
                    "replacement_text": "final",
                },
                # 3. Multiline block replacement across two spans with explicit font & color override
                {
                    "target": {
                        "page_number": 1,
                        "span_ids": [blk1["span_id"], blk2["span_id"]],
                    },
                    "replacement_text": "New First\nNew Second",
                    "style_overrides": {
                        "font_family": "liberation_serif",
                        "color": "#7c3aed",
                        "bold": True,
                    },
                },
                # 4. Inline rotated text (90 deg) replacement
                {
                    "target": {"page_number": 1, "span_id": rot90_sp["span_id"]},
                    "replacement_text": "Rotated90New",
                },
                # 5. Longer replacement into clear margin with Unicode Cyrillic
                {
                    "target": {"page_number": 1, "span_id": standalone_sp["span_id"]},
                    "replacement_text": "StandaloneShort Extended Кириллица",
                    "style_overrides": {"font_family": "noto_sans"},
                    "allow_margin_expansion": True,
                },
                # 6. Page 2 (rotated /Rotate=90) phrase replacement
                {
                    "target": {"page_number": 2, "span_id": p2_rot_sp["span_id"]},
                    "replacement_text": "Page2CleanEdit",
                },
            ],
        },
    )
    assert resp.status_code == 201
    out_data = resp.json()
    assert out_data["edited_filename"] == "contract_text_updated.pdf"
    assert out_data["replacements_applied"] == 6
    assert out_data["document_id"] != doc["id"]
    # Expansion warning surfaced cleanly
    assert any("margin" in w.lower() for w in out_data["warnings"])

    dl = step2_client.get(f"/api/v1/documents/{out_data['document_id']}/download", headers=headers)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-")
    assert len(PdfReader(io.BytesIO(dl.content)).pages) == 4

    with pymupdf.open(stream=dl.content, filetype="pdf") as out_pdf:
        op1 = out_pdf[0]
        p1_txt = op1.get_text()
        # Original replaced strings are genuinely removed (not merely covered!)
        assert "TargetWord" not in p1_txt
        assert op1.search_for("TargetWord") == []
        assert "BlockLineOne" not in p1_txt
        assert "BlockLineTwo" not in p1_txt
        assert "SideLabel90" not in p1_txt

        # Neighbors, untouched first occurrence, and replacement text all exist cleanly
        assert "Alpha" in p1_txt
        assert "Edited" in p1_txt
        assert "Omega" in p1_txt
        assert "SecondLineText" in p1_txt
        assert "New First" in p1_txt
        assert "New Second" in p1_txt
        assert "Rotated90New" in p1_txt
        assert "StandaloneShort Extended Кириллица" in p1_txt

        # Verify visual horizontal order on rendered PDF using word bounding boxes (y0 bucketed, then x0)
        words_sorted = sorted(op1.get_text("words"), key=lambda w: (round(w[1] / 6.0), w[0]))
        visual_words = [w[4] for w in words_sorted]
        visual_joined = " ".join(visual_words)
        assert "Alpha Edited Omega" in visual_joined
        assert "Invoice duplicate item and final footer" in visual_joined
        assert "SecondLineText" in visual_joined

        # Underlying embedded image and vector frame preserved; zero white cover-up rectangles!
        assert len(op1.get_images()) == 1
        drawings = op1.get_drawings()
        assert len(drawings) >= 1
        assert not any(d.get("fill") == (1.0, 1.0, 1.0) for d in drawings)

        # Rotated page 2 updated cleanly without losing KeepTop / KeepBottom
        op2_txt = out_pdf[1].get_text()
        assert "RotateTargetPhrase" not in op2_txt
        assert "Page2CleanEdit" in op2_txt
        assert "KeepTop" in op2_txt
        assert "KeepBottom" in op2_txt

        # Unrelated pages 3 & 4 remain intact
        assert out_pdf[2].get_text().strip() == ""
        assert len(out_pdf[3].get_images()) == 1

    # Source PDF remained byte-for-byte unchanged
    orig_dl = step2_client.get(f"/api/v1/documents/{doc['id']}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha


def test_collision_rejection_font_fallback_and_unsupported_chars(
    step2_client: TestClient,
) -> None:
    """Long inline collision is rejected cleanly (422); custom fonts map via fallback; unsupported chars fail safely."""
    headers = _auth_headers(step2_client, "guards@example.com")
    doc = _upload_pdf(step2_client, headers, "fixture.pdf", _make_rich_multipage_fixture_pdf())

    p1 = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/text",
        headers=headers,
    ).json()
    target_sp = next(s for s in _flatten_spans(p1) if s["text"] == "TargetWord")

    # 1. Very long single-line replacement directly next to "Omega" collides -> rejected (422), no text corruption
    too_long = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/replace",
        headers=headers,
        json={
            "replacements": [
                {
                    "target": {"page_number": 1, "span_id": target_sp["span_id"]},
                    "replacement_text": "ThisReplacementTextIsWayTooWideToFitBeforeOmega",
                }
            ]
        },
    )
    assert too_long.status_code == 422
    assert "too wide" in too_long.json()["detail"].lower()

    # 2. Unsupported private-use glyph rejected cleanly (422)
    bad_chars = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/replace",
        headers=headers,
        json={
            "replacements": [
                {
                    "target": {"page_number": 1, "span_id": target_sp["span_id"]},
                    "replacement_text": "\U000E0001\U000E0002",
                }
            ]
        },
    )
    assert bad_chars.status_code == 422

    # 3. Unknown custom/unavailable embedded font triggers documented fallback resolution
    custom_pdf = pymupdf.open()
    cp = custom_pdf.new_page(width=500, height=300)
    from app.services.font_registry_service import DEFAULT_FONTS_ASSETS_DIR

    cp.insert_text(
        (50, 80),
        "CustomHeading",
        fontname="customfont",
        fontfile=str(DEFAULT_FONTS_ASSETS_DIR / "noto" / "NotoSans-Regular.ttf"),
        fontsize=15,
    )
    # Replace internal embedded font name "NotoSans" -> "BrandXYZ" (same byte length keeps xrefs valid)
    custom_bytes = custom_pdf.tobytes(deflate=False).replace(b"NotoSans", b"BrandXYZ")
    custom_doc = _upload_pdf(step2_client, headers, "custom_font.pdf", custom_bytes)
    cp_text = step2_client.get(
        f"/api/v1/editing/documents/{custom_doc['id']}/pages/1/text",
        headers=headers,
    ).json()
    c_span = _flatten_spans(cp_text)[0]
    assert c_span["style"]["is_fallback_font"] is True
    assert "falling back" in (c_span["style"]["fallback_note"] or "").lower()

    fb_rep = step2_client.post(
        f"/api/v1/editing/documents/{custom_doc['id']}/text/replace",
        headers=headers,
        json={
            "replacements": [
                {
                    "target": {"page_number": 1, "span_id": c_span["span_id"]},
                    "replacement_text": "CleanEdit",
                }
            ]
        },
    )
    assert fb_rep.status_code == 201
    assert fb_rep.json()["replaced_items"][0]["fallback_used"] is True


def test_step2_auth_ownership_malformed_encrypted_scanned_db_cleanup_and_rate_limit(
    step2_client: TestClient,
    tmp_path: Path,
) -> None:
    """Enforce auth (401), ownership (404), encrypted/corrupt/scanned rejection (400/422), DB rollback cleanup, and 429 rate limit."""
    doc_uuid = str(uuid.uuid4())
    # Unauthenticated rejections
    assert step2_client.get(f"/api/v1/editing/documents/{doc_uuid}/pages/1/text").status_code == 401
    assert step2_client.post(
        f"/api/v1/editing/documents/{doc_uuid}/text/resolve",
        json={"page_number": 1, "span_id": "p1-b0-l0-s0"},
    ).status_code == 401
    assert step2_client.post(
        f"/api/v1/editing/documents/{doc_uuid}/text/replace",
        json={
            "replacements": [
                {
                    "target": {"page_number": 1, "span_id": "p1-b0-l0-s0"},
                    "replacement_text": "X",
                }
            ]
        },
    ).status_code == 401

    owner_headers = _auth_headers(step2_client, "step2_owner@example.com")
    other_headers = _auth_headers(step2_client, "step2_other@example.com")
    doc = _upload_pdf(step2_client, owner_headers, "owned.pdf", _make_rich_multipage_fixture_pdf())

    # Cross-user isolation
    assert (
        step2_client.get(
            f"/api/v1/editing/documents/{doc['id']}/pages/1/text",
            headers=other_headers,
        ).status_code
        == 404
    )
    assert (
        step2_client.post(
            f"/api/v1/editing/documents/{doc['id']}/text/replace",
            headers=other_headers,
            json={
                "replacements": [
                    {
                        "target": {"page_number": 1, "span_id": "any"},
                        "replacement_text": "Hijack",
                    }
                ]
            },
        ).status_code
        == 404
    )

    # Scanned page replacement rejected safely (422)
    scanned_rep = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/replace",
        headers=owner_headers,
        json={
            "replacements": [
                {
                    "target": {
                        "page_number": 4,
                        "selection_box": {"x": 0.1, "y": 0.1, "width": 0.3, "height": 0.1},
                    },
                    "replacement_text": "CannotEditScan",
                }
            ]
        },
    )
    assert scanned_rep.status_code == 422
    assert "scanned" in scanned_rep.json()["detail"].lower()

    # Invalid page number -> 400
    assert (
        step2_client.get(
            f"/api/v1/editing/documents/{doc['id']}/pages/99/text",
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Encrypted PDF -> 400
    enc_doc = _upload_pdf(step2_client, owner_headers, "enc.pdf", _make_rich_multipage_fixture_pdf())
    for p in tmp_path.rglob(f"{enc_doc['id']}.pdf"):
        p.write_bytes(_make_encrypted_pdf_bytes())
    assert (
        step2_client.get(
            f"/api/v1/editing/documents/{enc_doc['id']}/pages/1/text",
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Malformed PDF -> 400
    bad_doc = _upload_pdf(step2_client, owner_headers, "bad.pdf", _make_rich_multipage_fixture_pdf())
    for p in tmp_path.rglob(f"{bad_doc['id']}.pdf"):
        p.write_bytes(b"%PDF-1.4\n%%truncated-corrupted-body")
    assert (
        step2_client.get(
            f"/api/v1/editing/documents/{bad_doc['id']}/pages/1/text",
            headers=owner_headers,
        ).status_code
        == 400
    )

    # DB failure cleanup removes physical file
    p1_data = step2_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/text",
        headers=owner_headers,
    ).json()
    target_sp = next(s for s in _flatten_spans(p1_data) if s["text"] == "TargetWord")
    before_files = set(tmp_path.rglob("*.pdf"))

    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB failure"),
    ):
        db_fail = step2_client.post(
            f"/api/v1/editing/documents/{doc['id']}/text/replace",
            headers=owner_headers,
            json={
                "replacements": [
                    {
                        "target": {"page_number": 1, "span_id": target_sp["span_id"]},
                        "replacement_text": "Clean",
                    }
                ]
            },
        )
    assert db_fail.status_code == 500
    assert set(tmp_path.rglob("*.pdf")) == before_files

    # Rate limit enforcement (429) without altering global state after fixture cleanup
    from app.services.pdf_text_replacement_service import TEXT_EDIT_RATE_LIMIT_REQUESTS

    me_id = step2_client.get("/api/v1/auth/me", headers=owner_headers).json()["id"]
    pdf_text_edit_rate_limiter.clear_all()
    for _ in range(TEXT_EDIT_RATE_LIMIT_REQUESTS):
        pdf_text_edit_rate_limiter.check_and_record(f"text-edit:{me_id}")
    rate_resp = step2_client.post(
        f"/api/v1/editing/documents/{doc['id']}/text/replace",
        headers=owner_headers,
        json={
            "replacements": [
                {
                    "target": {"page_number": 1, "span_id": target_sp["span_id"]},
                    "replacement_text": "Clean",
                }
            ]
        },
    )
    assert rate_resp.status_code == 429
