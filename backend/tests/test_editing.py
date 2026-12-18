"""Focused pytest suite for Phase 8 Task 1 PDF editing metadata and preview endpoints."""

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
from main import app

TEST_SECRET_KEY = "test-only-signing-secret-do-not-use-in-production-123456"


def make_multi_geometry_pdf_bytes() -> bytes:
    """Build a 2-page PDF: Page 1 portrait (400x600, rot 0); Page 2 (400x600 rotated 90 deg -> 600x400)."""
    doc = pymupdf.open()
    try:
        p1 = doc.new_page(width=400, height=600)
        p1.insert_text((50, 80), "Page 1 Portrait", fontsize=14)

        p2 = doc.new_page(width=400, height=600)
        p2.insert_text((50, 80), "Page 2 Rotated 90", fontsize=14)
        p2.set_rotation(90)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def make_encrypted_pdf_bytes() -> bytes:
    """Create a password-encrypted PDF."""
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=400)
    writer.encrypt("secret123")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for editing tests."""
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
def edit_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """FastAPI TestClient configured with isolated DB and temporary storage."""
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
    password = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Editing Tester",
            "email": email,
            "password": password,
            "confirm_password": password,
        },
    )
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_raw_pdf(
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


def test_unauthenticated_metadata_and_preview_rejected(edit_client: TestClient) -> None:
    """Both editing metadata and preview endpoints require authentication (401)."""
    doc_id = str(uuid.uuid4())
    meta_resp = edit_client.get(f"/api/v1/editing/documents/{doc_id}/metadata")
    preview_resp = edit_client.get(
        f"/api/v1/editing/documents/{doc_id}/pages/1/preview"
    )
    assert meta_resp.status_code == 401
    assert preview_resp.status_code == 401


def test_authenticated_metadata_page_dimensions_and_rotation_accuracy(
    edit_client: TestClient,
) -> None:
    """Metadata endpoint returns accurate document ID, page count, point dimensions, and rotation."""
    headers = _auth_headers(edit_client, "edit_meta@example.com")
    doc = _upload_raw_pdf(
        edit_client, headers, "geometry.pdf", make_multi_geometry_pdf_bytes()
    )

    resp = edit_client.get(
        f"/api/v1/editing/documents/{doc['id']}/metadata",
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["document_id"] == doc["id"]
    assert data["original_filename"] == "geometry.pdf"
    assert data["page_count"] == 2
    assert len(data["pages"]) == 2

    p1 = data["pages"][0]
    assert p1["page_number"] == 1
    assert p1["width_pt"] == pytest.approx(400.0, abs=0.1)
    assert p1["height_pt"] == pytest.approx(600.0, abs=0.1)
    assert p1["rotation"] == 0

    p2 = data["pages"][1]
    assert p2["page_number"] == 2
    # Visual rect swaps width & height when rotated 90 degrees
    assert p2["width_pt"] == pytest.approx(600.0, abs=0.1)
    assert p2["height_pt"] == pytest.approx(400.0, abs=0.1)
    assert p2["rotation"] == 90


def test_valid_page_preview_png_headers_and_dpi_scaling(
    edit_client: TestClient,
) -> None:
    """Preview endpoint returns valid PNG bytes with exact page headers and scales with DPI."""
    headers = _auth_headers(edit_client, "edit_preview@example.com")
    doc = _upload_raw_pdf(
        edit_client, headers, "preview_doc.pdf", make_multi_geometry_pdf_bytes()
    )

    # Page 1 at 72 DPI -> ~400x600 px
    r_72 = edit_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/preview?dpi=72",
        headers=headers,
    )
    assert r_72.status_code == 200
    assert r_72.headers["content-type"].startswith("image/png")
    assert r_72.headers["x-page-number"] == "1"
    assert float(r_72.headers["x-page-width"]) == pytest.approx(400.0, abs=0.1)
    assert float(r_72.headers["x-page-height"]) == pytest.approx(600.0, abs=0.1)
    assert r_72.headers["x-page-rotation"] == "0"
    assert r_72.headers["x-render-dpi"] == "72"

    with Image.open(io.BytesIO(r_72.content)) as img_72:
        assert img_72.format == "PNG"
        assert img_72.size == (400, 600)

    # Page 2 (rotated 90) at 144 DPI -> ~1200x800 px (landscape)
    r_144 = edit_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/2/preview?dpi=144",
        headers=headers,
    )
    assert r_144.status_code == 200
    assert r_144.headers["x-page-number"] == "2"
    assert r_144.headers["x-page-rotation"] == "90"
    with Image.open(io.BytesIO(r_144.content)) as img_144:
        assert img_144.format == "PNG"
        assert img_144.width == 1200
        assert img_144.height == 800


def test_invalid_page_number_document_id_and_dpi_validation(
    edit_client: TestClient,
) -> None:
    """Reject out-of-range page numbers, unknown/invalid document IDs, and out-of-bounds DPI."""
    headers = _auth_headers(edit_client, "edit_validation@example.com")
    doc = _upload_raw_pdf(
        edit_client, headers, "bounds.pdf", make_multi_geometry_pdf_bytes()
    )

    # Invalid page numbers -> 400
    for bad_page in (0, -2, 3, 999):
        resp = edit_client.get(
            f"/api/v1/editing/documents/{doc['id']}/pages/{bad_page}/preview",
            headers=headers,
        )
        assert resp.status_code == 400

    # Out-of-bounds DPI -> 422 (FastAPI Query constraint 50..200)
    for bad_dpi in (10, 49, 201, 600):
        resp = edit_client.get(
            f"/api/v1/editing/documents/{doc['id']}/pages/1/preview?dpi={bad_dpi}",
            headers=headers,
        )
        assert resp.status_code == 422

    # Nonexistent valid UUID -> 404
    missing_id = str(uuid.uuid4())
    assert (
        edit_client.get(
            f"/api/v1/editing/documents/{missing_id}/metadata", headers=headers
        ).status_code
        == 404
    )
    assert (
        edit_client.get(
            f"/api/v1/editing/documents/{missing_id}/pages/1/preview", headers=headers
        ).status_code
        == 404
    )

    # Malformed UUID -> 422
    assert (
        edit_client.get(
            "/api/v1/editing/documents/not-a-uuid/metadata", headers=headers
        ).status_code
        == 422
    )


def test_cross_user_ownership_and_encrypted_corrupted_pdf_rejection(
    edit_client: TestClient,
    tmp_path: Path,
) -> None:
    """Enforce ownership isolation (404) and reject encrypted or corrupted PDFs safely (400)."""
    owner_headers = _auth_headers(edit_client, "edit_owner@example.com")
    other_headers = _auth_headers(edit_client, "edit_other@example.com")

    owner_doc = _upload_raw_pdf(
        edit_client, owner_headers, "private.pdf", make_multi_geometry_pdf_bytes()
    )

    # Cross-user access -> 404
    assert (
        edit_client.get(
            f"/api/v1/editing/documents/{owner_doc['id']}/metadata",
            headers=other_headers,
        ).status_code
        == 404
    )
    assert (
        edit_client.get(
            f"/api/v1/editing/documents/{owner_doc['id']}/pages/1/preview",
            headers=other_headers,
        ).status_code
        == 404
    )

    # Encrypted stored PDF -> 400
    enc_doc = _upload_raw_pdf(
        edit_client, owner_headers, "encrypted.pdf", make_multi_geometry_pdf_bytes()
    )
    for pdf_file in tmp_path.rglob(f"{enc_doc['id']}.pdf"):
        pdf_file.write_bytes(make_encrypted_pdf_bytes())

    enc_meta = edit_client.get(
        f"/api/v1/editing/documents/{enc_doc['id']}/metadata",
        headers=owner_headers,
    )
    enc_prev = edit_client.get(
        f"/api/v1/editing/documents/{enc_doc['id']}/pages/1/preview",
        headers=owner_headers,
    )
    assert enc_meta.status_code == 400
    assert "Encrypted" in enc_meta.json()["detail"]
    assert enc_prev.status_code == 400
    assert "Encrypted" in enc_prev.json()["detail"]

    # Corrupted stored PDF -> 400
    bad_doc = _upload_raw_pdf(
        edit_client, owner_headers, "corrupted.pdf", make_multi_geometry_pdf_bytes()
    )
    for pdf_file in tmp_path.rglob(f"{bad_doc['id']}.pdf"):
        pdf_file.write_bytes(b"%PDF-1.4\n%%corrupted-stream-data")

    bad_meta = edit_client.get(
        f"/api/v1/editing/documents/{bad_doc['id']}/metadata",
        headers=owner_headers,
    )
    bad_prev = edit_client.get(
        f"/api/v1/editing/documents/{bad_doc['id']}/pages/1/preview",
        headers=owner_headers,
    )
    assert bad_meta.status_code == 400
    assert bad_prev.status_code == 400


def test_apply_edits_unauthenticated_and_ownership_isolation(
    edit_client: TestClient,
) -> None:
    """POST /api/v1/editing/apply rejects unauthenticated (401) and cross-user (404) requests."""
    unauth = edit_client.post(
        "/api/v1/editing/apply",
        json={
            "document_id": str(uuid.uuid4()),
            "operations": [
                {"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Hi"}
            ],
        },
    )
    assert unauth.status_code == 401

    owner_headers = _auth_headers(edit_client, "apply_owner@example.com")
    other_headers = _auth_headers(edit_client, "apply_other@example.com")
    owner_doc = _upload_raw_pdf(
        edit_client, owner_headers, "report.pdf", make_multi_geometry_pdf_bytes()
    )

    cross = edit_client.post(
        "/api/v1/editing/apply",
        headers=other_headers,
        json={
            "document_id": owner_doc["id"],
            "operations": [
                {"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Hack"}
            ],
        },
    )
    assert cross.status_code == 404


def test_apply_all_editing_operations_rotated_pages_and_preserve_original(
    edit_client: TestClient,
    db_session: Session,
) -> None:
    """Apply text, textbox, highlight, rect, circle, line, and freehand across normal and rotated pages."""
    headers = _auth_headers(edit_client, "apply_all@example.com")
    source_bytes = make_multi_geometry_pdf_bytes()
    source_sha = hashlib.sha256(source_bytes).hexdigest()
    source_doc = _upload_raw_pdf(edit_client, headers, "contract.pdf", source_bytes)

    operations = [
        {
            "type": "text",
            "page_number": 1,
            "x": 0.1,
            "y": 0.25,
            "text": "Approved Stamp Text",
            "font_size": 16,
            "color": "#1d4ed8",
            "opacity": 0.9,
        },
        {
            "type": "textbox",
            "page_number": 1,
            "x": 0.1,
            "y": 0.35,
            "width": 0.5,
            "height": 0.15,
            "text": "Wrapped annotation box content",
            "font_size": 12,
            "color": "#111827",
            "fill_color": "#eff6ff",
            "border_color": "#2563eb",
            "border_width": 1.5,
            "opacity": 0.95,
            "align": "center",
        },
        {
            "type": "highlight",
            "page_number": 1,
            "x": 0.1,
            "y": 0.1,
            "width": 0.4,
            "height": 0.06,
            "color": "#fde047",
            "opacity": 0.35,
        },
        {
            "type": "rect",
            "page_number": 1,
            "x": 0.15,
            "y": 0.55,
            "width": 0.3,
            "height": 0.12,
            "color": "#dc2626",
            "fill_color": "#fee2e2",
            "stroke_width": 2.5,
            "opacity": 0.85,
        },
        {
            "type": "circle",
            "page_number": 1,
            "x": 0.55,
            "y": 0.55,
            "width": 0.25,
            "height": 0.15,
            "color": "#16a34a",
            "stroke_width": 2.0,
            "opacity": 1.0,
        },
        {
            "type": "line",
            "page_number": 1,
            "x1": 0.1,
            "y1": 0.78,
            "x2": 0.85,
            "y2": 0.78,
            "color": "#7c3aed",
            "stroke_width": 3.0,
            "opacity": 0.9,
        },
        {
            "type": "freehand",
            "page_number": 1,
            "points": [
                {"x": 0.2, "y": 0.85},
                {"x": 0.35, "y": 0.88},
                {"x": 0.5, "y": 0.84},
            ],
            "color": "#0f172a",
            "stroke_width": 2.0,
            "opacity": 1.0,
        },
        # Edit rotated (90 deg) Page 2 (visual 600x400)
        {
            "type": "text",
            "page_number": 2,
            "x": 0.5,
            "y": 0.5,
            "text": "RotatedCenter",
            "font_size": 14,
            "color": "#be123c",
        },
        {
            "type": "rect",
            "page_number": 2,
            "x": 0.1,
            "y": 0.1,
            "width": 0.2,
            "height": 0.25,
            "color": "#2563eb",
            "stroke_width": 2.0,
        },
    ]

    resp = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": source_doc["id"],
            "output_filename": "contract_final_v2",
            "operations": operations,
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["edited_filename"] == "contract_final_v2.pdf"
    assert data["page_count"] == 2
    assert data["operations_applied"] == 9
    assert data["document_id"] != source_doc["id"]

    # Persistence check in database
    persisted = db_session.get(Document, uuid.UUID(data["document_id"]))
    assert persisted is not None
    assert persisted.original_filename == "contract_final_v2.pdf"
    assert persisted.mime_type == "application/pdf"
    assert persisted.page_count == 2

    # Download edited PDF and inspect generated content
    dl = edit_client.get(f"/api/v1/documents/{data['document_id']}/download", headers=headers)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-")

    reader = PdfReader(io.BytesIO(dl.content))
    assert len(reader.pages) == 2

    with pymupdf.open(stream=dl.content, filetype="pdf") as fitz_out:
        p1_text = fitz_out[0].get_text()
        assert "Page 1 Portrait" in p1_text
        assert "Approved Stamp Text" in p1_text
        assert "Wrapped annotation box content" in p1_text
        # Textbox fill/border + highlight + rect + circle + line + freehand drawings all emitted
        assert len(fitz_out[0].get_drawings()) >= 6

        p2 = fitz_out[1]
        assert "Page 2 Rotated 90" in p2.get_text()
        p2_words = [w for w in p2.get_text("words") if w[4] == "RotatedCenter"]
        assert len(p2_words) == 1
        # Visual 600x400 rotated page -> x=0.5 starts at ~300pt
        assert 290.0 <= p2_words[0][0] <= 315.0

        p2_drawings = p2.get_drawings()
        assert len(p2_drawings) >= 1
        # x=0.1..0.3 of 600pt => ~60..180pt, y=0.1..0.35 of 400pt => ~40..140pt
        rect_box = p2_drawings[0]["rect"]
        assert 55.0 <= rect_box.x0 <= 65.0
        assert 175.0 <= rect_box.x1 <= 185.0
        assert 35.0 <= rect_box.y0 <= 45.0
        assert 135.0 <= rect_box.y1 <= 145.0

    # Verify original source PDF remained byte-for-byte unchanged
    dl_orig = edit_client.get(f"/api/v1/documents/{source_doc['id']}/download", headers=headers)
    assert hashlib.sha256(dl_orig.content).hexdigest() == source_sha


def test_apply_edits_validation_rejects_invalid_inputs(
    edit_client: TestClient,
) -> None:
    """Reject invalid coordinates, operation types, colors, point counts, operation caps, and page bounds."""
    headers = _auth_headers(edit_client, "apply_invalid@example.com")
    doc = _upload_raw_pdf(
        edit_client, headers, "sample.pdf", make_multi_geometry_pdf_bytes()
    )

    invalid_payloads = [
        # Coordinate > 1.0
        [{"type": "text", "page_number": 1, "x": 1.2, "y": 0.1, "text": "Out"}],
        # Negative coordinate
        [{"type": "text", "page_number": 1, "x": -0.1, "y": 0.2, "text": "Neg"}],
        # Box exceeds 1.0
        [{"type": "rect", "page_number": 1, "x": 0.8, "y": 0.2, "width": 0.3, "height": 0.1}],
        # Unknown operation type
        [{"type": "watermark", "page_number": 1, "x": 0.1, "y": 0.1}],
        # Invalid hex color
        [{"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Bad", "color": "blue"}],
        # Blank text
        [{"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "   "}],
        # Zero-length line
        [{"type": "line", "page_number": 1, "x1": 0.5, "y1": 0.5, "x2": 0.5, "y2": 0.5}],
        # Freehand < 2 points
        [{"type": "freehand", "page_number": 1, "points": [{"x": 0.1, "y": 0.1}]}],
        # Freehand > 2000 points
        [
            {
                "type": "freehand",
                "page_number": 1,
                "points": [{"x": 0.1, "y": 0.1} for _ in range(2001)],
            }
        ],
        # > 500 operations
        [
            {"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Spam"}
            for _ in range(501)
        ],
    ]

    for ops in invalid_payloads:
        resp = edit_client.post(
            "/api/v1/editing/apply",
            headers=headers,
            json={"document_id": doc["id"], "operations": ops},
        )
        assert resp.status_code == 422

    # Out-of-range page number on valid schema -> 400
    bad_page = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": doc["id"],
            "operations": [
                {"type": "text", "page_number": 99, "x": 0.1, "y": 0.1, "text": "Missing page"}
            ],
        },
    )
    assert bad_page.status_code == 400

    # Path traversal in output_filename -> 400
    unsafe_name = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": doc["id"],
            "output_filename": "../../evil.pdf",
            "operations": [
                {"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Safe"}
            ],
        },
    )
    assert unsafe_name.status_code == 400


def test_apply_edits_db_failure_cleans_up_stored_file(
    edit_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """If database persistence fails after saving edited PDF, the stored output file is deleted."""
    headers = _auth_headers(edit_client, "apply_cleanup@example.com")
    source_doc = _upload_raw_pdf(
        edit_client, headers, "cleanup.pdf", make_multi_geometry_pdf_bytes()
    )

    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB error"),
    ):
        resp = edit_client.post(
            "/api/v1/editing/apply",
            headers=headers,
            json={
                "document_id": source_doc["id"],
                "operations": [
                    {"type": "text", "page_number": 1, "x": 0.2, "y": 0.2, "text": "Rollback check"}
                ],
            },
        )

    assert resp.status_code == 500
    files_after = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    assert files_after == files_before
    assert db_session.query(Document).count() == 1


def test_security_edge_cases_control_chars_point_budget_and_non_pdf_rejection(
    edit_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Verify aggregate freehand budget, control chars, non-PDF MIME records, zero-width border, and 180/270 rotations."""
    headers = _auth_headers(edit_client, "audit_security@example.com")

    # Multi-rotation PDF (180 deg and 270 deg)
    rot_doc = pymupdf.open()
    try:
        p180 = rot_doc.new_page(width=400, height=500)
        p180.set_rotation(180)
        p270 = rot_doc.new_page(width=400, height=500)
        p270.set_rotation(270)
        rot_bytes = rot_doc.tobytes(deflate=True)
    finally:
        rot_doc.close()

    uploaded = _upload_raw_pdf(edit_client, headers, "rotations.pdf", rot_bytes)

    # Reject control characters in text
    ctrl_resp = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": uploaded["id"],
            "operations": [
                {"type": "text", "page_number": 1, "x": 0.1, "y": 0.1, "text": "Bad\x00Text"}
            ],
        },
    )
    assert ctrl_resp.status_code == 422

    # Reject aggregate freehand point budget > 50,000 across multiple operations
    heavy_stroke = {
        "type": "freehand",
        "page_number": 1,
        "points": [{"x": 0.1, "y": 0.1} for _ in range(2000)],
    }
    budget_resp = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": uploaded["id"],
            "operations": [heavy_stroke for _ in range(26)],
        },
    )
    assert budget_resp.status_code == 422

    # Reject non-PDF stored document (even if filename happens to end with .pdf, wrong mime_type)
    doc_record = db_session.get(Document, uuid.UUID(uploaded["id"]))
    assert doc_record is not None
    zip_doc_id = uuid.uuid4()
    zip_record = Document(
        id=zip_doc_id,
        user_id=doc_record.user_id,
        original_filename="fake.pdf",
        stored_filename=f"{zip_doc_id}.zip",
        storage_path=f"{doc_record.user_id}/{zip_doc_id}.zip",
        file_size=120,
        mime_type="application/zip",
        page_count=1,
    )
    (tmp_path / str(doc_record.user_id) / f"{zip_doc_id}.zip").write_bytes(b"PK\x03\x04fake")
    db_session.add(zip_record)
    db_session.commit()

    non_pdf_resp = edit_client.get(
        f"/api/v1/editing/documents/{zip_doc_id}/metadata", headers=headers
    )
    assert non_pdf_resp.status_code == 400

    # Valid edits on 180 and 270 rotated pages + zero-width textbox border
    ok_resp = edit_client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": uploaded["id"],
            "operations": [
                {
                    "type": "textbox",
                    "page_number": 1,
                    "x": 0.1,
                    "y": 0.1,
                    "width": 0.5,
                    "height": 0.2,
                    "text": "Edit on 180",
                    "border_color": "#2563eb",
                    "border_width": 0.0,
                },
                {
                    "type": "text",
                    "page_number": 2,
                    "x": 0.2,
                    "y": 0.3,
                    "text": "Edit on 270",
                },
            ],
        },
    )
    assert ok_resp.status_code == 201
    dl = edit_client.get(
        f"/api/v1/documents/{ok_resp.json()['document_id']}/download",
        headers=headers,
    )
    with pymupdf.open(stream=dl.content, filetype="pdf") as parsed:
        assert "Edit on 180" in parsed[0].get_text()
        assert "Edit on 270" in parsed[1].get_text()
        # border_width=0 and fill_color=None -> no vector border drawing added
        assert len(parsed[0].get_drawings()) == 0


def _make_three_page_pdf_bytes() -> bytes:
    """Create a 3-page PDF where Page 2 is rotated 90 degrees."""
    doc = pymupdf.open()
    try:
        for idx in range(1, 4):
            page = doc.new_page(width=400, height=600)
            page.insert_text((40, 60), f"Original Page {idx}", fontsize=12)
            if idx == 2:
                page.set_rotation(90)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def _make_sample_image(fmt: str, size: tuple[int, int] = (120, 60)) -> bytes:
    mode = "RGBA" if fmt.upper() == "PNG" else "RGB"
    color = (37, 99, 235, 220) if mode == "RGBA" else (37, 99, 235)
    img = Image.new(mode, size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt.upper())
    return buf.getvalue()


def test_watermark_auth_and_ownership_isolation(edit_client: TestClient) -> None:
    """POST /api/v1/editing/watermark enforces authentication (401) and ownership (404)."""
    unauth = edit_client.post(
        "/api/v1/editing/watermark",
        data={
            "document_id": str(uuid.uuid4()),
            "watermark_type": "text",
            "text": "DRAFT",
        },
    )
    assert unauth.status_code == 401

    owner_headers = _auth_headers(edit_client, "wm_owner@example.com")
    other_headers = _auth_headers(edit_client, "wm_other@example.com")
    owner_doc = _upload_raw_pdf(
        edit_client, owner_headers, "wm_source.pdf", _make_three_page_pdf_bytes()
    )

    cross = edit_client.post(
        "/api/v1/editing/watermark",
        headers=other_headers,
        data={
            "document_id": owner_doc["id"],
            "watermark_type": "text",
            "text": "CONFIDENTIAL",
        },
    )
    assert cross.status_code == 404


def test_text_watermark_positions_ranges_rotation_and_original_preserved(
    edit_client: TestClient,
    db_session: Session,
) -> None:
    """Apply text watermark across all or selected/ranged pages including 90-deg rotated page."""
    headers = _auth_headers(edit_client, "wm_text@example.com")
    source_bytes = _make_three_page_pdf_bytes()
    source_sha = hashlib.sha256(source_bytes).hexdigest()
    source_doc = _upload_raw_pdf(edit_client, headers, "memo.pdf", source_bytes)

    # 1. Diagonal across all 3 pages
    all_resp = edit_client.post(
        "/api/v1/editing/watermark",
        headers=headers,
        data={
            "document_id": source_doc["id"],
            "watermark_type": "text",
            "text": "CONFIDENTIAL",
            "font_size": "36",
            "color": "#dc2626",
            "opacity": "0.35",
            "position": "diagonal",
            "page_mode": "all",
            "output_filename": "memo_confidential",
        },
    )
    assert all_resp.status_code == 201
    all_data = all_resp.json()
    assert all_data["watermarked_filename"] == "memo_confidential.pdf"
    assert all_data["watermark_type"] == "text"
    assert all_data["pages_watermarked"] == 3
    assert all_data["page_count"] == 3

    persisted = db_session.get(Document, uuid.UUID(all_data["document_id"]))
    assert persisted is not None
    assert persisted.original_filename == "memo_confidential.pdf"

    dl_all = edit_client.get(
        f"/api/v1/documents/{all_data['document_id']}/download", headers=headers
    )
    assert dl_all.status_code == 200
    with pymupdf.open(stream=dl_all.content, filetype="pdf") as pdf_out:
        for idx in range(3):
            page_text = pdf_out[idx].get_text()
            assert f"Original Page {idx + 1}" in page_text
            assert "CONFIDENTIAL" in page_text

    # 2. Range selection ("1, 3" only -> Page 2 remains unwatermarked)
    range_resp = edit_client.post(
        "/api/v1/editing/watermark",
        headers=headers,
        data={
            "document_id": source_doc["id"],
            "watermark_type": "text",
            "text": "INTERNAL ONLY",
            "position": "bottom",
            "rotation": "0",
            "page_mode": "range",
            "page_ranges": "1, 3",
        },
    )
    assert range_resp.status_code == 201
    assert range_resp.json()["pages_watermarked"] == 2

    dl_range = edit_client.get(
        f"/api/v1/documents/{range_resp.json()['document_id']}/download",
        headers=headers,
    )
    with pymupdf.open(stream=dl_range.content, filetype="pdf") as pdf_range:
        assert "INTERNAL ONLY" in pdf_range[0].get_text()
        assert "INTERNAL ONLY" not in pdf_range[1].get_text()
        assert "INTERNAL ONLY" in pdf_range[2].get_text()

    # Original SHA-256 preserved byte-for-byte
    dl_orig = edit_client.get(
        f"/api/v1/documents/{source_doc['id']}/download", headers=headers
    )
    assert hashlib.sha256(dl_orig.content).hexdigest() == source_sha


def test_image_watermark_jpg_and_png_specific_pages_and_scale(
    edit_client: TestClient,
) -> None:
    """Apply JPG and PNG image watermarks with opacity, rotation, scale, and page filtering."""
    headers = _auth_headers(edit_client, "wm_image@example.com")
    source_doc = _upload_raw_pdf(
        edit_client, headers, "slides.pdf", _make_three_page_pdf_bytes()
    )

    # JPG watermark on specific page 2 (which is rotated 90 deg)
    jpg_bytes = _make_sample_image("JPEG", (180, 90))
    jpg_resp = edit_client.post(
        "/api/v1/editing/watermark",
        headers=headers,
        data={
            "document_id": source_doc["id"],
            "watermark_type": "image",
            "opacity": "0.4",
            "rotation": "30",
            "position": "center",
            "scale": "0.45",
            "page_mode": "specific",
            "page_ranges": "2",
        },
        files={"image": ("logo.jpg", jpg_bytes, "image/jpeg")},
    )
    assert jpg_resp.status_code == 201
    assert jpg_resp.json()["pages_watermarked"] == 1
    assert jpg_resp.json()["watermark_type"] == "image"

    dl_jpg = edit_client.get(
        f"/api/v1/documents/{jpg_resp.json()['document_id']}/download",
        headers=headers,
    )
    with pymupdf.open(stream=dl_jpg.content, filetype="pdf") as pdf_jpg:
        assert len(pdf_jpg[0].get_images()) == 0
        assert len(pdf_jpg[1].get_images()) == 1
        assert len(pdf_jpg[2].get_images()) == 0

    # PNG watermark on pages 1-2
    png_bytes = _make_sample_image("PNG", (120, 120))
    png_resp = edit_client.post(
        "/api/v1/editing/watermark",
        headers=headers,
        data={
            "document_id": source_doc["id"],
            "watermark_type": "image",
            "opacity": "0.5",
            "rotation": "-15",
            "position": "top",
            "scale": "0.25",
            "page_mode": "range",
            "page_ranges": "1-2",
        },
        files={"image": ("stamp.png", png_bytes, "image/png")},
    )
    assert png_resp.status_code == 201
    assert png_resp.json()["pages_watermarked"] == 2
    dl_png = edit_client.get(
        f"/api/v1/documents/{png_resp.json()['document_id']}/download",
        headers=headers,
    )
    with pymupdf.open(stream=dl_png.content, filetype="pdf") as pdf_png:
        assert len(pdf_png[0].get_images()) == 1
        assert len(pdf_png[1].get_images()) == 1
        assert len(pdf_png[2].get_images()) == 0


def test_watermark_validation_and_db_failure_cleanup(
    edit_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Reject invalid settings/images cleanly and clean up stored output files on DB rollback."""
    headers = _auth_headers(edit_client, "wm_invalid@example.com")
    source_doc = _upload_raw_pdf(
        edit_client, headers, "val.pdf", _make_three_page_pdf_bytes()
    )

    # Missing text on text watermark -> 422
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={"document_id": source_doc["id"], "watermark_type": "text", "text": "   "},
        ).status_code
        == 422
    )

    # Missing page_ranges when page_mode=range -> 422
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={
                "document_id": source_doc["id"],
                "watermark_type": "text",
                "text": "DRAFT",
                "page_mode": "range",
            },
        ).status_code
        == 422
    )

    # Out-of-bounds page range -> 400
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={
                "document_id": source_doc["id"],
                "watermark_type": "text",
                "text": "DRAFT",
                "page_mode": "range",
                "page_ranges": "1-9",
            },
        ).status_code
        == 400
    )

    # Missing image on image watermark -> 400
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={"document_id": source_doc["id"], "watermark_type": "image"},
        ).status_code
        == 400
    )

    # Spoofed/corrupted image content -> 400
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={"document_id": source_doc["id"], "watermark_type": "image"},
            files={"image": ("fake.jpg", b"not-a-jpeg", "image/jpeg")},
        ).status_code
        == 400
    )

    # Invalid hex color / opacity -> 422
    assert (
        edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={
                "document_id": source_doc["id"],
                "watermark_type": "text",
                "text": "DRAFT",
                "color": "red",
            },
        ).status_code
        == 422
    )

    # DB persistence failure cleans up stored watermarked PDF
    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB failure"),
    ):
        fail_resp = edit_client.post(
            "/api/v1/editing/watermark",
            headers=headers,
            data={
                "document_id": source_doc["id"],
                "watermark_type": "text",
                "text": "ROLLBACK",
            },
        )
    assert fail_resp.status_code == 500
    files_after = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    assert files_after == files_before
    assert db_session.query(Document).count() == 1
