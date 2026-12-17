"""Isolated tests for Phase 4 PDF upload, validation, storage, and ownership."""

from collections.abc import Generator
import io
from pathlib import Path

from fastapi.testclient import TestClient
from pypdf import PdfWriter
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from main import app

TEST_SECRET_KEY = "test-only-signing-secret-do-not-use-in-production-123456"


def make_valid_pdf_bytes(num_pages: int = 2) -> bytes:
    """Create a minimal valid in-memory PDF with the requested page count."""
    writer = PdfWriter()
    for _ in range(num_pages):
        writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for document tests."""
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
def doc_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """FastAPI TestClient configured with isolated DB and temporary storage path."""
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


def _create_user_headers(
    client: TestClient,
    email: str,
    full_name: str = "Test User",
) -> dict[str, str]:
    password = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": full_name,
            "email": email,
            "password": password,
            "confirm_password": password,
        },
    )
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    token = login_resp.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def test_unauthenticated_document_endpoints_rejected(doc_client: TestClient) -> None:
    """All document endpoints must reject unauthenticated requests with 401."""
    fake_id = "00000000-0000-0000-0000-000000000001"
    pdf_bytes = make_valid_pdf_bytes(1)

    assert (
        doc_client.post(
            "/api/v1/documents/upload",
            files={"file": ("test.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 401
    )
    assert (
        doc_client.post(
            "/api/v1/documents/upload/multiple",
            files=[("files", ("test.pdf", pdf_bytes, "application/pdf"))],
        ).status_code
        == 401
    )
    assert doc_client.get("/api/v1/documents/").status_code == 401
    assert doc_client.get(f"/api/v1/documents/{fake_id}").status_code == 401
    assert doc_client.get(f"/api/v1/documents/{fake_id}/download").status_code == 401
    assert doc_client.delete(f"/api/v1/documents/{fake_id}").status_code == 401


def test_valid_pdf_upload_persistence_and_uuid_storage(
    doc_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Valid PDF upload stores UUID-named file outside public dir and persists metadata."""
    headers = _create_user_headers(doc_client, "owner@example.com")
    pdf_bytes = make_valid_pdf_bytes(num_pages=3)

    resp = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("Quarterly Report.pdf", pdf_bytes, "application/octet-stream")},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["original_filename"] == "Quarterly Report.pdf"
    assert body["file_size"] == len(pdf_bytes)
    assert body["page_count"] == 3
    assert body["mime_type"] == "application/pdf"
    assert "storage_path" not in body
    assert "stored_filename" not in body

    record = db_session.query(Document).one()
    assert record.original_filename == "Quarterly Report.pdf"
    assert record.stored_filename == f"{record.id}.pdf"
    assert (tmp_path / record.storage_path).is_file()


def test_pdf_validation_rejects_invalid_files(
    doc_client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Reject bad extension, bad signature, empty file, oversized file, path traversal, and corrupted PDF."""
    headers = _create_user_headers(doc_client, "validator@example.com")
    valid_pdf = make_valid_pdf_bytes(1)

    # Bad extension
    bad_ext = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("notes.txt", valid_pdf, "application/pdf")},
    )
    assert bad_ext.status_code == 400

    # Path traversal filename
    traversal = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("../../evil.pdf", valid_pdf, "application/pdf")},
    )
    assert traversal.status_code == 400

    # Invalid PDF signature (spoofed MIME type)
    bad_sig = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("fake.pdf", b"NOT_A_PDF_HEADER", "application/pdf")},
    )
    assert bad_sig.status_code == 400

    # Empty file
    empty_resp = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("empty.pdf", b"", "application/pdf")},
    )
    assert empty_resp.status_code == 400

    # Corrupted PDF with %PDF- header
    corrupted = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("broken.pdf", b"%PDF-1.7\ngarbage-corrupted-xref", "application/pdf")},
    )
    assert corrupted.status_code == 400

    # Oversized file
    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    oversized_bytes = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 64))
    oversized = doc_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("huge.pdf", oversized_bytes, "application/pdf")},
    )
    assert oversized.status_code == 413

    # Ensure zero files were written to isolated storage
    stored_files = [p for p in tmp_path.rglob("*") if p.is_file()]
    assert stored_files == []


def test_multiple_pdf_upload_independent_results(
    doc_client: TestClient,
    tmp_path: Path,
) -> None:
    """Multi-upload handles each file independently and leaves no orphaned files on failures."""
    headers = _create_user_headers(doc_client, "multi@example.com")
    pdf1 = make_valid_pdf_bytes(1)
    pdf2 = make_valid_pdf_bytes(4)

    resp = doc_client.post(
        "/api/v1/documents/upload/multiple",
        headers=headers,
        files=[
            ("files", ("doc1.pdf", pdf1, "application/pdf")),
            ("files", ("bad.pdf", b"not-a-pdf", "application/pdf")),
            ("files", ("doc2.pdf", pdf2, "application/pdf")),
        ],
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["uploaded_count"] == 2
    assert data["failed_count"] == 1
    assert len(data["results"]) == 3
    assert data["results"][0]["success"] is True
    assert data["results"][1]["success"] is False
    assert data["results"][2]["success"] is True

    stored_files = [p for p in tmp_path.rglob("*.pdf") if p.is_file()]
    assert len(stored_files) == 2


def test_list_details_download_delete_and_ownership_isolation(
    doc_client: TestClient,
    tmp_path: Path,
) -> None:
    """Users can list, inspect, download, and delete only their own documents."""
    user_a_headers = _create_user_headers(doc_client, "usera@example.com", "User A")
    user_b_headers = _create_user_headers(doc_client, "userb@example.com", "User B")

    pdf_bytes = make_valid_pdf_bytes(2)
    up_resp = doc_client.post(
        "/api/v1/documents/upload",
        headers=user_a_headers,
        files={"file": ("contract.pdf", pdf_bytes, "application/pdf")},
    )
    assert up_resp.status_code == 201
    doc_id = up_resp.json()["id"]

    # User A listing & details
    list_a = doc_client.get("/api/v1/documents/?page=1&page_size=10", headers=user_a_headers)
    assert list_a.status_code == 200
    assert list_a.json()["total"] == 1
    assert list_a.json()["items"][0]["id"] == doc_id

    details_a = doc_client.get(f"/api/v1/documents/{doc_id}", headers=user_a_headers)
    assert details_a.status_code == 200
    assert details_a.json()["page_count"] == 2

    # User B ownership isolation (must see empty list and 404 on details/download/delete)
    list_b = doc_client.get("/api/v1/documents/", headers=user_b_headers)
    assert list_b.status_code == 200
    assert list_b.json()["total"] == 0

    assert doc_client.get(f"/api/v1/documents/{doc_id}", headers=user_b_headers).status_code == 404
    assert (
        doc_client.get(f"/api/v1/documents/{doc_id}/download", headers=user_b_headers).status_code
        == 404
    )
    assert doc_client.delete(f"/api/v1/documents/{doc_id}", headers=user_b_headers).status_code == 404

    # User A download
    dl_resp = doc_client.get(f"/api/v1/documents/{doc_id}/download", headers=user_a_headers)
    assert dl_resp.status_code == 200
    assert dl_resp.headers["content-type"] == "application/pdf"
    assert 'filename="contract.pdf"' in dl_resp.headers["content-disposition"]
    assert dl_resp.content == pdf_bytes

    # User A delete removes DB record and physical file
    del_resp = doc_client.delete(f"/api/v1/documents/{doc_id}", headers=user_a_headers)
    assert del_resp.status_code == 200
    assert doc_client.get(f"/api/v1/documents/{doc_id}", headers=user_a_headers).status_code == 404
    assert [p for p in tmp_path.rglob("*.pdf") if p.is_file()] == []
