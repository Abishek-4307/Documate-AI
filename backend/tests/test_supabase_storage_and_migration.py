"""Automated tests for storage abstraction, Supabase Storage, API compatibility, and PDF migration."""

from collections.abc import Generator
import hashlib
import io
import json
from pathlib import Path
import uuid

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import httpx
import pymupdf
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, normalize_supabase_project_url, settings
from app.core.database import Base, get_db
from app.core.logging import scrub_sensitive_text
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from app.models.user import User
from app.services.pdf_chunking_service import extract_and_chunk_pdf
from app.services.storage_service import (
    LocalDocumentStorage,
    StorageBackendError,
    StorageSecurityError,
    SupabaseDocumentStorage,
    get_document_storage,
    normalize_and_validate_storage_path,
)
from main import app
from scripts.migrate_local_pdfs_to_supabase import migrate_local_documents_to_supabase

TEST_SECRET_KEY = "test-only-storage-phase-secret-do-not-use-in-production-4321"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


def _create_pdf_bytes(text: str = "DocuMate Supabase Storage PDF") -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 72), text, fontsize=11)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


class _InMemoryMockSupabaseStorage:
    """In-memory Supabase Storage REST v1 simulator for offline unit/API tests."""

    def __init__(self, expected_key: str, bucket: str = "documate-documents") -> None:
        self.expected_key = expected_key
        self.bucket = bucket
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.requests: list[tuple[str, str, str]] = []
        self.force_upload_status: int | None = None
        self.force_download_status: int | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append((request.method, str(request.url), request.url.path))
        if (
            request.headers.get("authorization") != f"Bearer {self.expected_key}"
            or request.headers.get("apikey") != self.expected_key
        ):
            return httpx.Response(401, json={"error": "Unauthorized"})

        sign_prefix = f"/storage/v1/object/sign/{self.bucket}/"
        obj_prefix = f"/storage/v1/object/{self.bucket}/"
        delete_path = f"/storage/v1/object/{self.bucket}"

        path = request.url.path
        if request.method == "POST" and path.startswith(sign_prefix):
            rel = path[len(sign_prefix) :]
            if rel not in self.objects:
                return httpx.Response(404, json={"error": "not_found"})
            body = json.loads(request.content.decode("utf-8"))
            ttl = body.get("expiresIn", 60)
            return httpx.Response(
                200,
                json={"signedURL": f"/object/sign/{self.bucket}/{rel}?token=signed_{ttl}_tok"},
            )

        if request.method == "POST" and path.startswith(obj_prefix):
            if self.force_upload_status is not None:
                return httpx.Response(self.force_upload_status, json={"error": "upload_failed"})
            rel = path[len(obj_prefix) :]
            upsert = request.headers.get("x-upsert", "false").lower() == "true"
            if rel in self.objects and not upsert:
                return httpx.Response(409, json={"error": "Duplicate"})
            content_type = request.headers.get("content-type", "application/pdf")
            self.objects[rel] = (request.content, content_type)
            return httpx.Response(200, json={"Key": f"{self.bucket}/{rel}"})

        if request.method == "HEAD" and path.startswith(obj_prefix):
            rel = path[len(obj_prefix) :]
            if rel not in self.objects:
                return httpx.Response(404)
            data, ctype = self.objects[rel]
            return httpx.Response(
                200,
                headers={"Content-Length": str(len(data)), "Content-Type": ctype},
            )

        if request.method == "GET" and path.startswith(obj_prefix):
            if self.force_download_status is not None:
                return httpx.Response(self.force_download_status, json={"error": "download_failed"})
            rel = path[len(obj_prefix) :]
            if rel not in self.objects:
                return httpx.Response(404, json={"error": "not_found"})
            data, ctype = self.objects[rel]
            return httpx.Response(
                200,
                content=data,
                headers={"Content-Length": str(len(data)), "Content-Type": ctype},
            )

        if request.method == "DELETE" and path == delete_path:
            payload = json.loads(request.content.decode("utf-8"))
            deleted = []
            for prefix in payload.get("prefixes", []):
                if prefix in self.objects:
                    del self.objects[prefix]
                    deleted.append({"name": prefix})
            return httpx.Response(200, json=deleted)

        return httpx.Response(404, json={"error": "unknown_route"})

    def make_storage(self, temp_dir: Path) -> SupabaseDocumentStorage:
        client = httpx.Client(transport=httpx.MockTransport(self.handler))
        return SupabaseDocumentStorage(
            supabase_url="https://mockproj.supabase.co",
            service_role_key=self.expected_key,
            bucket=self.bucket,
            temp_dir=temp_dir,
            http_client=client,
        )


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(test_engine, "connect")
    def _enable_fk(dbapi_conn, _rec) -> None:
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


def _register_and_auth(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass!123"
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": "User", "email": email, "password": pw, "confirm_password": pw},
    )
    assert reg.status_code in (200, 201), reg.text
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert login.status_code == 200, login.text
    tok = client.cookies.get(settings.AUTH_COOKIE_NAME)
    assert tok
    return {"Authorization": f"Bearer {tok}"}


# ---------------------------------------------------------------------------
# 1. Configuration & Path Security Validation
# ---------------------------------------------------------------------------


def test_storage_settings_validation_and_backend_factory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Default backend stays local
    local_cfg = Settings()
    assert local_cfg.DOCUMENT_STORAGE_BACKEND == "local"
    assert local_cfg.SUPABASE_STORAGE_BUCKET == "documate-documents"

    # Missing or insecure Supabase configuration rejected cleanly
    with pytest.raises(ValidationError):
        Settings(
            DOCUMENT_STORAGE_BACKEND="supabase",
            SUPABASE_URL="http://insecure.supabase.co",
            SUPABASE_SERVICE_ROLE_KEY="service-role-secret",
        )
    with pytest.raises(ValidationError):
        Settings(
            DOCUMENT_STORAGE_BACKEND="supabase",
            SUPABASE_URL="https://proj.supabase.co",
            SUPABASE_SERVICE_ROLE_KEY="",
        )
    with pytest.raises(ValidationError):
        Settings(
            DOCUMENT_STORAGE_BACKEND="supabase",
            SUPABASE_URL="https://proj.supabase.co",
            SUPABASE_SERVICE_ROLE_KEY="service-role-secret",
            SUPABASE_STORAGE_BUCKET="Invalid_Bucket!",
        )

    valid_supabase = Settings(
        DOCUMENT_STORAGE_BACKEND="supabase",
        SUPABASE_URL="https://proj.supabase.co/rest/v1/",
        SUPABASE_SERVICE_ROLE_KEY="sb_secret_test_key_abcdef123456",
        SUPABASE_STORAGE_BUCKET="documate-documents",
    )
    assert valid_supabase.normalized_supabase_url == "https://proj.supabase.co"
    assert normalize_supabase_project_url("https://proj.supabase.co/storage/v1") == "https://proj.supabase.co"
    assert normalize_supabase_project_url("https://proj.supabase.co/rest/v1") == "https://proj.supabase.co"

    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_BACKEND", "local")
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    assert isinstance(get_document_storage(), LocalDocumentStorage)


def test_invalid_storage_paths_rejected_and_signed_query_scrubbed() -> None:
    for unsafe in (
        "",
        "../secret.pdf",
        "user/../secret.pdf",
        "/abs/path.pdf",
        "user\\file.pdf",
        "C:file.pdf",
        "user/bad\x00.pdf",
        "user/file?token=abc",
    ):
        with pytest.raises(StorageSecurityError):
            normalize_and_validate_storage_path(unsafe)

    scrubbed = scrub_sensitive_text(
        "https://proj.supabase.co/storage/v1/object/sign/documate-documents/u/f.pdf?token=secretTokenValue99&apikey=sb_secret_rawKey123456"
    )
    assert "secretTokenValue99" not in scrubbed
    assert "sb_secret_rawKey123456" not in scrubbed
    assert "token=***REDACTED***" in scrubbed
    assert "apikey=***REDACTED***" in scrubbed
    assert "sb_secret_rawKey123456" not in scrub_sensitive_text("err sb_secret_rawKey123456")


# ---------------------------------------------------------------------------
# 2. Local Storage & Mocked Supabase Storage Operations
# ---------------------------------------------------------------------------


def test_local_storage_lifecycle(tmp_path: Path) -> None:
    storage = LocalDocumentStorage(base_dir=tmp_path)
    uid = uuid.uuid4()
    did = uuid.uuid4()
    pdf_bytes = _create_pdf_bytes("Local storage PDF")

    stored_name, rel_path = storage.save_pdf(uid, did, pdf_bytes)
    assert stored_name == f"{did}.pdf"
    assert rel_path == f"{uid}/{did}.pdf"
    assert storage.exists(rel_path) is True

    meta = storage.get_file_metadata(rel_path)
    assert meta is not None and meta.size_bytes == len(pdf_bytes)
    assert b"".join(storage.open_stream(rel_path, chunk_size=128)) == pdf_bytes
    assert storage.compute_sha256(rel_path) == hashlib.sha256(pdf_bytes).hexdigest()

    with storage.local_file(rel_path) as resolved:
        assert resolved is not None and resolved.is_file()

    assert storage.delete_file(rel_path) is True
    assert storage.exists(rel_path) is False
    assert storage.delete_file(rel_path) is False


def test_supabase_storage_operations_failures_and_temp_cleanup(tmp_path: Path) -> None:
    mock = _InMemoryMockSupabaseStorage(expected_key="svc-secret-key-123")
    temp_dir = tmp_path / "supa_tmp"
    storage = mock.make_storage(temp_dir)

    uid = uuid.uuid4()
    did = uuid.uuid4()
    pdf_bytes = _create_pdf_bytes("Cloud PDF payload")

    stored_name, rel_path = storage.save_pdf(uid, did, pdf_bytes)
    assert rel_path == f"{uid}/{stored_name}"
    assert rel_path in mock.objects
    assert storage.exists(rel_path) is True

    # Missing object returns None / False cleanly and stream raises FileNotFoundError
    missing_rel = f"{uid}/{uuid.uuid4()}.pdf"
    assert storage.exists(missing_rel) is False
    assert storage.get_file_metadata(missing_rel) is None
    assert storage.delete_file(missing_rel) is False
    with pytest.raises(FileNotFoundError):
        b"".join(storage.open_stream(missing_rel))

    # Context-managed local_file cleans up temporary file automatically
    with storage.local_file(rel_path) as temp_path:
        assert temp_path is not None and temp_path.is_file()
        assert storage.is_managed_local_path(temp_path) is True
        assert temp_path.read_bytes() == pdf_bytes
    assert list(temp_dir.glob("*")) == []

    # Invalid paths do NOT trigger remote HTTP requests
    before_count = len(mock.requests)
    assert storage.resolve_existing_file("../escape.pdf") is None
    assert storage.delete_file("..\\escape.pdf") is False
    assert len(mock.requests) == before_count

    # Signed URL TTL is bounded and contains signed path
    signed = storage.create_signed_url(rel_path, expires_in_seconds=900)
    assert "token=signed_300_tok" in signed

    # Failed upload & download raise StorageBackendError without leaking key
    mock.force_upload_status = 500
    with pytest.raises(StorageBackendError) as up_exc:
        storage.save_pdf(uid, uuid.uuid4(), pdf_bytes)
    assert "svc-secret-key-123" not in str(up_exc.value)
    mock.force_upload_status = None

    mock.force_download_status = 502
    with pytest.raises(StorageBackendError) as dl_exc:
        b"".join(storage.open_stream(rel_path))
    assert "svc-secret-key-123" not in str(dl_exc.value)
    mock.force_download_status = None

    # Delete removes object cleanly
    assert storage.delete_file(rel_path) is True
    assert storage.exists(rel_path) is False


# ---------------------------------------------------------------------------
# 3. End-to-End FastAPI Compatibility, Ownership & Orphan Rollback with Supabase
# ---------------------------------------------------------------------------


def test_end_to_end_api_operations_and_ownership_with_supabase_storage(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mock = _InMemoryMockSupabaseStorage(expected_key="svc-secret-key-e2e")
    temp_dir = tmp_path / "supa_api_tmp"
    supa_storage = mock.make_storage(temp_dir)

    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "AI_ENCRYPTION_KEY", TEST_AI_ENCRYPTION_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_BACKEND", "supabase")
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://mockproj.supabase.co")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "svc-secret-key-e2e")
    monkeypatch.setattr(
        "app.services.storage_service.get_document_storage",
        lambda: supa_storage,
    )
    monkeypatch.setattr(
        "app.services.document_service.get_document_storage",
        lambda: supa_storage,
    )
    monkeypatch.setattr(
        "app.services.pdf_compression_service.get_document_storage",
        lambda: supa_storage,
    )
    monkeypatch.setattr(
        "app.services.pdf_editing_service.get_document_storage",
        lambda: supa_storage,
    )
    monkeypatch.setattr(
        "app.services.pdf_chunking_service.get_document_storage",
        lambda: supa_storage,
    )

    token_revocation_store.clear()
    login_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            headers_a = _register_and_auth(client, "supa.owner@example.com")
            headers_b = _register_and_auth(client, "supa.other@example.com")

            # Upload -> stored inside private Supabase mock bucket
            pdf_bytes = _create_pdf_bytes("End to end cloud PDF text content")
            up = client.post(
                "/api/v1/documents/upload",
                headers=headers_a,
                files={"file": ("cloud.pdf", pdf_bytes, "application/pdf")},
            )
            assert up.status_code == 201, up.text
            doc_json = up.json()
            doc_id = doc_json["id"]
            assert len(mock.objects) == 1

            # Streaming download works without writing temp files
            dl = client.get(f"/api/v1/documents/{doc_id}/download", headers=headers_a)
            assert dl.status_code == 200
            assert dl.content == pdf_bytes
            assert list(temp_dir.glob("*")) == []

            # Editing page preview uses temp file & middleware cleans it up right after request
            prev = client.get(
                f"/api/v1/editing/documents/{doc_id}/pages/1/preview",
                headers=headers_a,
            )
            assert prev.status_code == 200
            assert prev.content.startswith(b"\x89PNG")
            assert list(temp_dir.glob("*")) == []

            # Compression reads original from Supabase & writes compressed copy to Supabase
            comp = client.post(
                "/api/v1/compression/compress",
                headers=headers_a,
                json={"document_id": doc_id, "compression_level": "recommended"},
            )
            assert comp.status_code == 201, comp.text
            assert len(mock.objects) == 2
            assert list(temp_dir.glob("*")) == []

            # Chunking/AI text extraction pipeline accepts Supabase temp files cleanly
            db_doc = db_session.query(Document).filter(Document.id == uuid.UUID(doc_id)).one()
            with supa_storage.local_file(db_doc.storage_path) as local_tmp:
                assert local_tmp is not None
                extracted = extract_and_chunk_pdf(document=db_doc, file_path=local_tmp)
                assert extracted.total_pages == 1
                assert extracted.chunks

            # Cross-user access prevention across download, preview, compress, delete
            assert client.get(f"/api/v1/documents/{doc_id}/download", headers=headers_b).status_code == 404
            assert client.get(f"/api/v1/editing/documents/{doc_id}/pages/1/preview", headers=headers_b).status_code == 404
            assert client.delete(f"/api/v1/documents/{doc_id}", headers=headers_b).status_code == 404
            assert len(mock.objects) == 2

            # Delete original document removes only its Supabase object
            assert client.delete(f"/api/v1/documents/{doc_id}", headers=headers_a).status_code == 200
            assert len(mock.objects) == 1

            # Failed DB commit rolls back and deletes uploaded Supabase object (no orphans)
            with monkeypatch.context() as mp:
                from app.repositories.document_repository import DocumentRepository

                def fail_create(*args, **kwargs):
                    raise SQLAlchemyError("simulated db failure")

                mp.setattr(DocumentRepository, "create", fail_create)
                failed_up = client.post(
                    "/api/v1/documents/upload",
                    headers=headers_a,
                    files={"file": ("rollback.pdf", pdf_bytes, "application/pdf")},
                )
                assert failed_up.status_code == 500
            assert len(mock.objects) == 1
            assert list(temp_dir.glob("*")) == []
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 4. Idempotent PDF Migration Utility Tests
# ---------------------------------------------------------------------------


def test_migration_utility_dry_run_verify_and_idempotency(
    db_session: Session, tmp_path: Path
) -> None:
    local_root = tmp_path / "local_docs"
    local_storage = LocalDocumentStorage(base_dir=local_root)
    mock = _InMemoryMockSupabaseStorage(expected_key="svc-secret-key-mig")
    supa_storage = mock.make_storage(tmp_path / "supa_mig_tmp")

    # Seed user and two documents cleanly in isolated SQLite session (never touching real DB)
    uid = uuid.UUID("42182982-5d82-4749-a9ed-9b9e6a4a7b62")
    user = User(
        id=uid,
        full_name="Migration User",
        email="mig@example.com",
        hashed_password="$argon2id$v=19$m=65536,t=3,p=4$fake$fakehashvalue",
        is_active=True,
        is_verified=True,
    )
    db_session.add(user)
    db_session.flush()

    doc_present_id = uuid.UUID("448cd9bd-68d9-488e-a820-25379e5d325b")
    pdf_bytes = _create_pdf_bytes("Existing PDF file preserved cleanly")
    stored_filename, rel_path = local_storage.save_pdf(uid, doc_present_id, pdf_bytes)
    assert rel_path == "42182982-5d82-4749-a9ed-9b9e6a4a7b62/448cd9bd-68d9-488e-a820-25379e5d325b.pdf"

    doc_missing_id = uuid.uuid4()
    db_session.add_all(
        [
            Document(
                id=doc_present_id,
                user_id=uid,
                original_filename="existing.pdf",
                stored_filename=stored_filename,
                storage_path=rel_path,
                file_size=len(pdf_bytes),
                mime_type="application/pdf",
                page_count=1,
            ),
            Document(
                id=doc_missing_id,
                user_id=uid,
                original_filename="missing.pdf",
                stored_filename=f"{doc_missing_id}.pdf",
                storage_path=f"{uid}/{doc_missing_id}.pdf",
                file_size=1234,
                mime_type="application/pdf",
                page_count=1,
            ),
        ]
    )
    db_session.commit()

    # 1. Dry-run previews upload and reports missing file without modifying storage or DB
    dry_report = migrate_local_documents_to_supabase(
        db_session, local_storage, supa_storage, dry_run=True
    )
    assert dry_report.total_records == 2
    assert dry_report.would_upload == 1
    assert dry_report.missing_local == 1
    assert dry_report.uploaded == 0
    assert len(mock.objects) == 0

    # 2. Failed upload reports failure safely without deleting local file
    mock.force_upload_status = 500
    fail_report = migrate_local_documents_to_supabase(
        db_session, local_storage, supa_storage, dry_run=False
    )
    assert fail_report.failed == 1
    assert local_storage.exists(rel_path) is True
    mock.force_upload_status = None

    # 3. Live run uploads with exact storage_path, verifies size + SHA-256, keeps local file
    live_report = migrate_local_documents_to_supabase(
        db_session, local_storage, supa_storage, dry_run=False
    )
    assert live_report.uploaded == 1
    assert live_report.missing_local == 1
    assert live_report.failed == 0
    assert rel_path in mock.objects
    assert mock.objects[rel_path][0] == pdf_bytes
    assert local_storage.exists(rel_path) is True

    # 4. Re-running is 100% idempotent (matching checksum skipped without re-uploading)
    before_reqs = len(mock.requests)
    second_report = migrate_local_documents_to_supabase(
        db_session, local_storage, supa_storage, dry_run=False
    )
    assert second_report.skipped_matching == 1
    assert second_report.uploaded == 0
    assert second_report.missing_local == 1
    assert not any(
        m == "POST" for m, _, _ in mock.requests[before_reqs:]
    )


def test_supabase_storage_strips_rest_v1_and_supports_sb_secret_key(
    tmp_path: Path,
) -> None:
    """Verify /rest/v1 or /storage/v1 suffixes are stripped and exact Storage API URLs & sb_secret keys work."""
    sb_key = "sb_secret_mock_only_value_0123456789"
    mock = _InMemoryMockSupabaseStorage(expected_key=sb_key)
    seen_headers: list[tuple[str | None, str | None]] = []

    def inspecting_transport(request: httpx.Request) -> httpx.Response:
        seen_headers.append(
            (request.headers.get("apikey"), request.headers.get("authorization"))
        )
        return mock.handler(request)

    storage = SupabaseDocumentStorage(
        supabase_url="https://mockproj.supabase.co/rest/v1/",
        service_role_key=sb_key,
        bucket="documate-documents",
        temp_dir=tmp_path / "supa_url_norm_tmp",
        http_client=httpx.Client(transport=httpx.MockTransport(inspecting_transport)),
    )

    uid = uuid.uuid4()
    did = uuid.uuid4()
    rel_path = f"{uid}/{did}.pdf"
    expected_obj_url = (
        f"https://mockproj.supabase.co/storage/v1/object/documate-documents/{rel_path}"
    )
    expected_del_url = (
        "https://mockproj.supabase.co/storage/v1/object/documate-documents"
    )
    pdf_bytes = _create_pdf_bytes("Exact URL verification PDF")

    storage.save_pdf(uid, did, pdf_bytes)
    assert storage.exists(rel_path) is True
    assert b"".join(storage.open_stream(rel_path)) == pdf_bytes
    assert storage.delete_file(rel_path) is True

    methods_and_urls = [(m, url) for m, url, _ in mock.requests]
    assert methods_and_urls == [
        ("POST", expected_obj_url),
        ("HEAD", expected_obj_url),
        ("GET", expected_obj_url),
        ("DELETE", expected_del_url),
    ]
    assert all("/rest/v1" not in url for _, url in methods_and_urls)
    assert seen_headers == [(sb_key, f"Bearer {sb_key}")] * 4
