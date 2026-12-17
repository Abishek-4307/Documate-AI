"""Focused pytest suite for Phase 6 PDF compression and optimization."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream, NameObject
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


def make_compressible_pdf_bytes(*, with_metadata: bool = True) -> bytes:
    """Build a valid PDF with uncompressed repetitive text streams and an uncompressed image."""
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=800)

    # Inject a large uncompressed content stream so stream compression reduces size measurably
    repeated_ops = "\n".join(
        f"BT /F1 12 Tf 50 {750 - (i % 600)} Td (DocuMate Compression Test Line {i}) Tj ET"
        for i in range(180)
    ).encode("latin-1")
    stream = ContentStream(None, writer)
    stream.set_data(repeated_ops)
    page[NameObject("/Contents")] = writer._add_object(stream)

    if with_metadata:
        writer.add_metadata({"/Title": "Verbose Report Title", "/Author": "QA Author"})

    # Embed a high-resolution noisy-gradient image saved as PDF page and merge or append page
    img = Image.new("RGB", (800, 800))
    pixels = img.load()
    for x in range(800):
        for y in range(800):
            pixels[x, y] = ((x * 3) % 256, (y * 5) % 256, ((x + y) * 2) % 256)
    img_buf = io.BytesIO()
    img.save(img_buf, format="PDF")
    img_reader = PdfReader(io.BytesIO(img_buf.getvalue()))
    writer.add_page(img_reader.pages[0])

    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def make_small_pdf_bytes() -> bytes:
    """Build a minimal 1-page blank PDF that is already near-minimal size."""
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for compression tests."""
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
def comp_client(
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
            "full_name": "Compression Tester",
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


def test_unauthenticated_compression_rejected(comp_client: TestClient) -> None:
    """Unauthenticated POST /api/v1/compression/compress must return 401."""
    resp = comp_client.post(
        "/api/v1/compression/compress",
        json={"document_id": "00000000-0000-0000-0000-000000000001"},
    )
    assert resp.status_code == 401


def test_compress_pdf_levels_size_calculations_and_original_preserved(
    comp_client: TestClient,
    tmp_path: Path,
) -> None:
    """Compression reduces compressible PDF across levels, preserves original, and persists output."""
    headers = _auth_headers(comp_client, "compress@example.com")
    source_bytes = make_compressible_pdf_bytes(with_metadata=True)
    orig_hash = hashlib.sha256(source_bytes).hexdigest()
    source_doc = _upload_raw_pdf(comp_client, headers, "annual_report.pdf", source_bytes)

    sizes_by_level: dict[str, int] = {}
    for level in ("low", "recommended", "high"):
        resp = comp_client.post(
            "/api/v1/compression/compress",
            headers=headers,
            json={
                "document_id": source_doc["id"],
                "compression_level": level,
                "remove_metadata": False,
            },
        )
        assert resp.status_code == 201
        data = resp.json()
        assert data["original_filename"] == "annual_report.pdf"
        assert data["compressed_filename"] == "annual_report_compressed.pdf"
        assert data["original_file_size"] == len(source_bytes)
        assert data["compressed_file_size"] < data["original_file_size"]
        assert data["bytes_saved"] == data["original_file_size"] - data["compressed_file_size"]
        expected_pct = round((data["bytes_saved"] / data["original_file_size"]) * 100, 2)
        assert data["percentage_reduction"] == expected_pct
        assert data["compression_level"] == level
        assert data["processing_status"] == "compressed"
        assert data["document"]["id"] == data["document_id"]
        assert data["document"]["page_count"] == 2
        assert "storage_path" not in data["document"]

        # Verify output file is downloadable and readable
        dl = comp_client.get(
            f"/api/v1/documents/{data['document_id']}/download",
            headers=headers,
        )
        assert dl.status_code == 200
        assert len(dl.content) == data["compressed_file_size"]
        reader = PdfReader(io.BytesIO(dl.content))
        assert len(reader.pages) == 2

        sizes_by_level[level] = data["compressed_file_size"]

    # High compression should be at least as small as low compression
    assert sizes_by_level["high"] <= sizes_by_level["low"]

    # Original source document must remain byte-for-byte unchanged
    orig_dl = comp_client.get(
        f"/api/v1/documents/{source_doc['id']}/download",
        headers=headers,
    )
    assert orig_dl.status_code == 200
    assert hashlib.sha256(orig_dl.content).hexdigest() == orig_hash

    # Invalid compression level rejected
    bad_level = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers,
        json={"document_id": source_doc["id"], "compression_level": "ultra"},
    )
    assert bad_level.status_code == 422

    # 1 original + 3 compressed files persisted
    stored_files = [p for p in tmp_path.rglob("*.pdf") if p.is_file()]
    assert len(stored_files) == 4


def test_metadata_cleanup_and_already_optimized_reporting(
    comp_client: TestClient,
) -> None:
    """remove_metadata strips PDF Info fields; already-optimized PDFs report accurate zero savings."""
    headers = _auth_headers(comp_client, "meta@example.com")
    source_bytes = make_compressible_pdf_bytes(with_metadata=True)
    source_doc = _upload_raw_pdf(comp_client, headers, "meta_doc.pdf", source_bytes)

    cleaned_resp = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers,
        json={
            "document_id": source_doc["id"],
            "compression_level": "recommended",
            "remove_metadata": True,
        },
    )
    assert cleaned_resp.status_code == 201
    cleaned_id = cleaned_resp.json()["document_id"]

    dl = comp_client.get(f"/api/v1/documents/{cleaned_id}/download", headers=headers)
    cleaned_reader = PdfReader(io.BytesIO(dl.content))
    assert not cleaned_reader.metadata or "/Title" not in cleaned_reader.metadata

    # Minimal 1-page blank PDF cannot shrink meaningfully -> honest reporting
    tiny_doc = _upload_raw_pdf(comp_client, headers, "tiny.pdf", make_small_pdf_bytes())
    tiny_resp = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers,
        json={"document_id": tiny_doc["id"], "compression_level": "low"},
    )
    assert tiny_resp.status_code == 201
    tiny_data = tiny_resp.json()
    assert tiny_data["bytes_saved"] >= 0
    assert tiny_data["compressed_file_size"] <= tiny_data["original_file_size"]
    if tiny_data["bytes_saved"] == 0:
        assert tiny_data["processing_status"] == "already_optimized"


def test_invalid_encrypted_ownership_and_cleanup_on_db_failure(
    comp_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Reject corrupted/encrypted PDFs, enforce ownership, and clean up stored file on DB failure."""
    headers_a = _auth_headers(comp_client, "comp_a@example.com")
    headers_b = _auth_headers(comp_client, "comp_b@example.com")

    valid_doc = _upload_raw_pdf(
        comp_client, headers_a, "valid.pdf", make_compressible_pdf_bytes()
    )

    # Cross-user ownership check -> 404
    cross_resp = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers_b,
        json={"document_id": valid_doc["id"], "compression_level": "recommended"},
    )
    assert cross_resp.status_code == 404

    # Simulate DB failure on create -> must clean up stored compressed file (no orphans)
    files_before = len([p for p in tmp_path.rglob("*.pdf") if p.is_file()])
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB error"),
    ):
        db_fail_resp = comp_client.post(
            "/api/v1/compression/compress",
            headers=headers_a,
            json={"document_id": valid_doc["id"], "compression_level": "recommended"},
        )
    assert db_fail_resp.status_code == 500
    files_after = len([p for p in tmp_path.rglob("*.pdf") if p.is_file()])
    assert files_after == files_before

    # Replace file on disk with encrypted PDF -> 400
    record = (
        db_session.query(Document)
        .filter(Document.id == uuid.UUID(valid_doc["id"]))
        .one()
    )
    enc_writer = PdfWriter()
    enc_writer.add_blank_page(200, 200)
    enc_writer.encrypt("secret123")
    enc_buf = io.BytesIO()
    enc_writer.write(enc_buf)
    (tmp_path / record.storage_path).write_bytes(enc_buf.getvalue())

    enc_resp = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers_a,
        json={"document_id": valid_doc["id"], "compression_level": "recommended"},
    )
    assert enc_resp.status_code == 400

    # Replace file on disk with corrupted bytes -> 400
    (tmp_path / record.storage_path).write_bytes(b"%PDF-1.4\ncorrupted-garbage")
    corrupt_resp = comp_client.post(
        "/api/v1/compression/compress",
        headers=headers_a,
        json={"document_id": valid_doc["id"], "compression_level": "recommended"},
    )
    assert corrupt_resp.status_code == 400
