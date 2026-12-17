"""Focused pytest suite for Phase 5 PDF organization endpoints and pypdf processing."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path

from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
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


def make_distinct_pdf_bytes(page_widths: list[int]) -> bytes:
    """Create a valid PDF whose pages have distinct widths so order/extraction is verifiable."""
    writer = PdfWriter()
    for width in page_widths:
        writer.add_blank_page(width=width, height=400)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for Phase 5 tests."""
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
def org_client(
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


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    password = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Org Tester",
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


def _upload_pdf(
    client: TestClient,
    headers: dict[str, str],
    filename: str,
    widths: list[int],
) -> dict:
    raw = make_distinct_pdf_bytes(widths)
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def _download_reader(
    client: TestClient,
    headers: dict[str, str],
    doc_id: str,
) -> tuple[PdfReader, bytes]:
    resp = client.get(f"/api/v1/documents/{doc_id}/download", headers=headers)
    assert resp.status_code == 200
    return PdfReader(io.BytesIO(resp.content)), resp.content


def test_unauthenticated_organization_endpoints_rejected(
    org_client: TestClient,
) -> None:
    """All 7 organization endpoints require authentication."""
    fake_id = "00000000-0000-0000-0000-000000000001"
    assert (
        org_client.post(
            "/api/v1/organization/merge",
            json={"document_ids": [fake_id, fake_id]},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/split",
            json={"document_id": fake_id, "mode": "every_page"},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/organize",
            json={"document_id": fake_id, "page_order": [1]},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/rotate",
            json={"document_id": fake_id, "rotation": 90, "apply_to_all": True},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/extract",
            json={"document_id": fake_id, "pages": [1]},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/remove-pages",
            json={"document_id": fake_id, "pages": [1]},
        ).status_code
        == 401
    )
    assert (
        org_client.post(
            "/api/v1/organization/page-numbers",
            json={"document_id": fake_id},
        ).status_code
        == 401
    )


def test_merge_pdfs_in_requested_order_and_preserve_originals(
    org_client: TestClient,
) -> None:
    """Merge two PDFs in exact requested order without altering original files."""
    headers = _auth_headers(org_client, "merge@example.com")
    doc1 = _upload_pdf(org_client, headers, "first.pdf", [210, 220])
    doc2 = _upload_pdf(org_client, headers, "second.pdf", [310])

    _, orig1_bytes = _download_reader(org_client, headers, doc1["id"])
    orig1_hash = hashlib.sha256(orig1_bytes).hexdigest()

    # Merge [doc2, doc1] to confirm exact order
    resp = org_client.post(
        "/api/v1/organization/merge",
        headers=headers,
        json={
            "document_ids": [doc2["id"], doc1["id"]],
            "output_filename": "combined_custom.pdf",
        },
    )
    assert resp.status_code == 201
    merged = resp.json()
    assert merged["original_filename"] == "combined_custom.pdf"
    assert merged["page_count"] == 3

    reader, _ = _download_reader(org_client, headers, merged["id"])
    widths = [int(float(page.mediabox.width)) for page in reader.pages]
    assert widths == [310, 210, 220]

    # Original unchanged
    _, post_orig1_bytes = _download_reader(org_client, headers, doc1["id"])
    assert hashlib.sha256(post_orig1_bytes).hexdigest() == orig1_hash


def test_split_pdf_by_ranges_and_every_page(org_client: TestClient) -> None:
    """Split supports both custom page ranges and splitting every page separately."""
    headers = _auth_headers(org_client, "split@example.com")
    doc = _upload_pdf(org_client, headers, "multi.pdf", [200, 250, 300, 350])

    range_resp = org_client.post(
        "/api/v1/organization/split",
        headers=headers,
        json={"document_id": doc["id"], "mode": "ranges", "ranges": "1-2, 4"},
    )
    assert range_resp.status_code == 201
    range_data = range_resp.json()
    assert range_data["created_count"] == 2
    assert range_data["documents"][0]["page_count"] == 2
    assert range_data["documents"][1]["page_count"] == 1

    r0, _ = _download_reader(org_client, headers, range_data["documents"][0]["id"])
    assert [int(float(p.mediabox.width)) for p in r0.pages] == [200, 250]

    every_resp = org_client.post(
        "/api/v1/organization/split",
        headers=headers,
        json={"document_id": doc["id"], "mode": "every_page"},
    )
    assert every_resp.status_code == 201
    every_data = every_resp.json()
    assert every_data["created_count"] == 4
    assert all(item["page_count"] == 1 for item in every_data["documents"])

    # Invalid range tests
    bad_range = org_client.post(
        "/api/v1/organization/split",
        headers=headers,
        json={"document_id": doc["id"], "mode": "ranges", "ranges": "3-1"},
    )
    assert bad_range.status_code == 400

    oob_range = org_client.post(
        "/api/v1/organization/split",
        headers=headers,
        json={"document_id": doc["id"], "mode": "ranges", "ranges": "1-9"},
    )
    assert oob_range.status_code == 400


def test_organize_reorder_and_validation(org_client: TestClient) -> None:
    """Organize reorders pages and rejects incomplete or duplicate page lists."""
    headers = _auth_headers(org_client, "organize@example.com")
    doc = _upload_pdf(org_client, headers, "book.pdf", [210, 260, 310])

    ok_resp = org_client.post(
        "/api/v1/organization/organize",
        headers=headers,
        json={"document_id": doc["id"], "page_order": [3, 1, 2]},
    )
    assert ok_resp.status_code == 201
    reordered_reader, _ = _download_reader(org_client, headers, ok_resp.json()["id"])
    assert [int(float(p.mediabox.width)) for p in reordered_reader.pages] == [310, 210, 260]

    # Duplicate / missing / out-of-bounds page_order rejected
    assert (
        org_client.post(
            "/api/v1/organization/organize",
            headers=headers,
            json={"document_id": doc["id"], "page_order": [1, 1, 2]},
        ).status_code
        == 400
    )
    assert (
        org_client.post(
            "/api/v1/organization/organize",
            headers=headers,
            json={"document_id": doc["id"], "page_order": [1, 2, 99]},
        ).status_code
        == 400
    )


def test_rotate_extract_and_remove_pages(org_client: TestClient) -> None:
    """Rotate selected pages, extract pages in original order, and remove pages safely."""
    headers = _auth_headers(org_client, "pages@example.com")
    doc = _upload_pdf(org_client, headers, "deck.pdf", [200, 240, 280, 320])

    # Rotate only page 2 by 90 degrees
    rot_resp = org_client.post(
        "/api/v1/organization/rotate",
        headers=headers,
        json={"document_id": doc["id"], "rotation": 90, "pages": [2]},
    )
    assert rot_resp.status_code == 201
    rot_reader, _ = _download_reader(org_client, headers, rot_resp.json()["id"])
    assert [p.rotation for p in rot_reader.pages] == [0, 90, 0, 0]

    # Invalid page number on rotate
    assert (
        org_client.post(
            "/api/v1/organization/rotate",
            headers=headers,
            json={"document_id": doc["id"], "rotation": 180, "pages": [10]},
        ).status_code
        == 400
    )

    # Extract pages [4, 2] -> preserves original order [2, 4]
    ext_resp = org_client.post(
        "/api/v1/organization/extract",
        headers=headers,
        json={"document_id": doc["id"], "pages": [4, 2]},
    )
    assert ext_resp.status_code == 201
    ext_reader, _ = _download_reader(org_client, headers, ext_resp.json()["id"])
    assert [int(float(p.mediabox.width)) for p in ext_reader.pages] == [240, 320]

    # Remove pages [1, 3] -> keeps [2, 4]
    rem_resp = org_client.post(
        "/api/v1/organization/remove-pages",
        headers=headers,
        json={"document_id": doc["id"], "pages": [1, 3]},
    )
    assert rem_resp.status_code == 201
    rem_reader, _ = _download_reader(org_client, headers, rem_resp.json()["id"])
    assert [int(float(p.mediabox.width)) for p in rem_reader.pages] == [240, 320]

    # Removing all pages is rejected
    assert (
        org_client.post(
            "/api/v1/organization/remove-pages",
            headers=headers,
            json={"document_id": doc["id"], "ranges": "1-4"},
        ).status_code
        == 400
    )


def test_add_page_numbers_and_preserve_original(org_client: TestClient) -> None:
    """Page numbers overlay stamps readable numbers starting at start_number."""
    headers = _auth_headers(org_client, "numbers@example.com")
    doc = _upload_pdf(org_client, headers, "manual.pdf", [400, 400, 400])

    num_resp = org_client.post(
        "/api/v1/organization/page-numbers",
        headers=headers,
        json={
            "document_id": doc["id"],
            "start_number": 5,
            "placement": "bottom_center",
            "font_size": 14,
        },
    )
    assert num_resp.status_code == 201
    numbered_doc = num_resp.json()
    assert numbered_doc["page_count"] == 3

    numbered_reader, _ = _download_reader(org_client, headers, numbered_doc["id"])
    extracted = [page.extract_text().strip() for page in numbered_reader.pages]
    assert extracted == ["5", "6", "7"]

    # Original remains blank / unmodified
    orig_reader, _ = _download_reader(org_client, headers, doc["id"])
    assert [page.extract_text().strip() for page in orig_reader.pages] == ["", "", ""]


def test_cross_user_isolation_and_corrupted_source_pdf(
    org_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Users cannot process another user's document, and corrupted stored PDFs return 400."""
    headers_a = _auth_headers(org_client, "ownera@example.com")
    headers_b = _auth_headers(org_client, "otherb@example.com")
    doc_a = _upload_pdf(org_client, headers_a, "secret.pdf", [250, 250])

    # User B receives 404 attempting to process User A's document
    assert (
        org_client.post(
            "/api/v1/organization/rotate",
            headers=headers_b,
            json={"document_id": doc_a["id"], "rotation": 90, "apply_to_all": True},
        ).status_code
        == 404
    )
    assert (
        org_client.post(
            "/api/v1/organization/merge",
            headers=headers_b,
            json={"document_ids": [doc_a["id"], doc_a["id"]]},
        ).status_code
        == 404
    )

    # Corrupt the stored file on disk to test corrupted PDF handling
    record = db_session.query(Document).one()
    (tmp_path / record.storage_path).write_bytes(b"%PDF-1.4\ncorrupted-bytes")

    corrupt_resp = org_client.post(
        "/api/v1/organization/rotate",
        headers=headers_a,
        json={"document_id": doc_a["id"], "rotation": 90, "apply_to_all": True},
    )
    assert corrupt_resp.status_code == 400
