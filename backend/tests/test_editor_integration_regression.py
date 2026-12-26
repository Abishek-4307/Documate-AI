"""Cross-feature Step 6 integration & PDF-integrity tests across all Advanced PDF Editor steps."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
import pymupdf
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.services.pdf_image_editing_service import IMAGE_EDIT_RATE_LIMITER
from app.services.pdf_page_management_service import PAGE_MANAGEMENT_RATE_LIMITER
from app.services.pdf_text_replacement_service import pdf_text_edit_rate_limiter
from main import app

TEST_SECRET_KEY = "unit-test-step6-full-editor-integration-32chars"


def _make_png(color: tuple[int, int, int, int] = (30, 110, 220, 200)) -> bytes:
    img = Image.new("RGBA", (80, 60), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_source_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text((50, 70), "Contract Draft Title", fontsize=16, fontname="hebo")
    p1.insert_text((50, 110), "DeleteThisConfidentialTag", fontsize=12, fontname="helv")
    p1.insert_text((50, 150), "Retained Neighbor Paragraph", fontsize=12, fontname="helv")
    p1.draw_rect(pymupdf.Rect(40, 40, 550, 240), color=(0.1, 0.2, 0.7), width=1.5)

    p2 = doc.new_page(width=595, height=842)
    p2.insert_text((50, 80), "Second Page Body", fontsize=14, fontname="tiro")
    return doc.tobytes()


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
def step6_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    pdf_text_edit_rate_limiter.clear_all()
    IMAGE_EDIT_RATE_LIMITER.clear()
    PAGE_MANAGEMENT_RATE_LIMITER.clear()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    pdf_text_edit_rate_limiter.clear_all()
    IMAGE_EDIT_RATE_LIMITER.clear()
    PAGE_MANAGEMENT_RATE_LIMITER.clear()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pwd = "Step6StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Step6 Integrator",
            "email": email,
            "password": pwd,
            "confirm_password": pwd,
        },
    )
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def test_cross_feature_editor_pipeline_and_delete_existing_text(
    step6_client: TestClient,
) -> None:
    """
    Exercise a real PDF sequentially across all 6 capabilities:
    Phase 8/Step 1 rich text -> Step 2 replace & genuine text deletion ->
    Step 4 image add/crop -> Step 5 insert blank/rotate/reorder -> pypdf & PyMuPDF integrity.
    """
    headers = _auth_headers(step6_client, "pipeline6@example.com")
    orig_bytes = _make_source_pdf()
    orig_hash = hashlib.sha256(orig_bytes).hexdigest()

    upload_resp = step6_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("master.pdf", orig_bytes, "application/pdf")},
    )
    assert upload_resp.status_code == 201
    doc0_id = upload_resp.json()["id"]

    # 1. Step 1 / Phase 8 Rich-text overlay on Page 1
    apply_resp = step6_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": doc0_id,
            "operations": [
                {
                    "type": "textbox",
                    "page_number": 1,
                    "x": 0.1,
                    "y": 0.35,
                    "width": 0.5,
                    "height": 0.1,
                    "text": "Added Rich Text Note",
                    "font_family": "liberation_serif",
                    "font_size": 14,
                    "color": "#1d4ed8",
                    "bold": True,
                    "italic": True,
                    "underline": True,
                    "align": "left",
                    "line_spacing": 1.25,
                    "opacity": 0.9,
                }
            ],
        },
    )
    assert apply_resp.status_code == 201
    doc1_id = apply_resp.json()["document_id"]

    # 2. Step 2/6 Genuine Existing-Text Replace AND Delete Selected Text
    text_resp = step6_client.get(
        f"/api/v1/editing/documents/{doc1_id}/pages/1/text", headers=headers
    )
    assert text_resp.status_code == 200
    spans = [
        sp
        for blk in text_resp.json()["blocks"]
        for ln in blk["lines"]
        for sp in ln["spans"]
    ]
    title_span = next(s for s in spans if "Contract Draft Title" in s["text"])
    delete_span = next(s for s in spans if "DeleteThisConfidentialTag" in s["text"])

    rep_resp = step6_client.post(
        f"/api/v1/editing/documents/{doc1_id}/text/replace",
        headers=headers,
        json={
            "replacements": [
                {
                    "target": {
                        "page_number": 1,
                        "span_id": title_span["span_id"],
                        "expected_original_text": title_span["text"],
                    },
                    "replacement_text": "Executed Agreement Title",
                },
                {
                    "target": {
                        "page_number": 1,
                        "span_id": delete_span["span_id"],
                        "expected_original_text": delete_span["text"],
                    },
                    "delete_text": True,
                },
            ]
        },
    )
    assert rep_resp.status_code == 201
    doc2_id = rep_resp.json()["document_id"]

    # 3. Step 4 Add PNG image & clip-crop it on Page 1
    add_img = step6_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/add",
        headers=headers,
        data={
            "page_number": "1",
            "x": "0.65",
            "y": "0.08",
            "width": "0.25",
            "height": "0.12",
            "opacity": "0.9",
        },
        files={"file": ("seal.png", _make_png(), "image/png")},
    )
    assert add_img.status_code == 201
    doc3_id = add_img.json()["document_id"]

    # 4. Step 5 Insert Blank Page at end -> Reorder [3, 1, 2] -> Rotate page 1 by 90
    ins_resp = step6_client.post(
        f"/api/v1/editing/documents/{doc3_id}/pages/insert-blank",
        headers=headers,
        json={"position": "end", "page_size": "A4"},
    )
    assert ins_resp.status_code == 201
    doc4_id = ins_resp.json()["document_id"]

    re_resp = step6_client.post(
        f"/api/v1/editing/documents/{doc4_id}/pages/reorder",
        headers=headers,
        json={"page_order": [3, 1, 2]},
    )
    assert re_resp.status_code == 201
    doc5_id = re_resp.json()["document_id"]

    rot_resp = step6_client.post(
        f"/api/v1/editing/documents/{doc5_id}/pages/rotate",
        headers=headers,
        json={"pages": [2], "angle": 90},
    )
    assert rot_resp.status_code == 201
    final_id = rot_resp.json()["document_id"]

    # 5. Reopen final output via pypdf & PyMuPDF and verify complete integrity
    dl = step6_client.get(f"/api/v1/documents/{final_id}/download", headers=headers)
    assert dl.status_code == 200
    final_bytes = dl.content
    assert len(PdfReader(io.BytesIO(final_bytes)).pages) == 3

    with pymupdf.open(stream=final_bytes, filetype="pdf") as d:
        assert d[0].get_text().strip() == ""  # reordered blank page moved to index 0
        p1_text = d[1].get_text()  # original page 1 now at index 1
        assert "Executed Agreement Title" in p1_text
        assert "DeleteThisConfidentialTag" not in p1_text
        assert "Contract Draft Title" not in p1_text
        assert "Retained Neighbor Paragraph" in p1_text
        assert "Added Rich Text Note" in p1_text
        assert d[1].rotation == 90
        assert len(d[1].get_image_info()) == 1
        assert len(d[1].get_drawings()) >= 1
        assert "Second Page Body" in d[2].get_text()

    # Original source document remained completely immutable
    orig_dl = step6_client.get(f"/api/v1/documents/{doc0_id}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == orig_hash
