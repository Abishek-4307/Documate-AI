"""Phase 17 comprehensive security, authorization, PDF hardening, logging, and performance tests."""

from collections.abc import Generator
from datetime import datetime, timedelta, timezone
import io
import logging
from pathlib import Path
import time
import uuid

from cryptography.fernet import Fernet
from fastapi import HTTPException
from fastapi.testclient import TestClient
import jwt
import pymupdf
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.logging import (
    _RedactingFormatter,
    _SensitiveDataFilter,
    configure_logging,
    scrub_sensitive_text,
)
from app.core.security import (
    create_access_token,
    login_rate_limiter,
    token_revocation_store,
    verify_password,
)
from app.models.ai_research import ResearchSession
from app.models.ai_translation_history import TranslationHistoryRecord
from app.models.ai_workflow import AiWorkflow
from app.models.user import User
from app.services.auth_service import AuthService
from app.services.dashboard_service import DashboardService
from app.utils.pdf_validator import sanitize_pdf_filename
from main import app

TEST_SECRET_KEY = "test-only-phase17-security-secret-do-not-use-in-prod-9876"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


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


@pytest.fixture
def sec_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    monkeypatch.setattr(settings, "AI_ENCRYPTION_KEY", TEST_AI_ENCRYPTION_KEY)

    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    AuthService.reset_forgot_password_rate_limit()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    AuthService.reset_forgot_password_rate_limit()


def _create_pdf_bytes(text: str = "Phase 17 security test PDF") -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 72), text, fontsize=11)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


def _register_and_auth(
    client: TestClient,
    email: str,
    full_name: str = "Test User",
) -> tuple[dict[str, str], str]:
    pw = "StrongPass!123"
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": full_name,
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    assert reg.status_code in (200, 201), reg.text
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert login.status_code == 200, login.text
    token = client.cookies.get(settings.AUTH_COOKIE_NAME)
    assert token
    return {"Authorization": f"Bearer {token}"}, token


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str = "sample.pdf") -> dict:
    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, _create_pdf_bytes(), "application/pdf")},
    )
    assert res.status_code == 201, res.text
    return res.json()


# ---------------------------------------------------------------------------
# 1. Authentication, Password Hashing, JWT Lifecycle & Security Headers
# ---------------------------------------------------------------------------


def test_auth_lifecycle_jwt_security_and_headers(
    sec_client: TestClient, db_session: Session
) -> None:
    headers_a, token_a = _register_and_auth(sec_client, "usera@example.com", "User A")

    # Security headers must be present on auth responses including Cache-Control: no-store
    me_res = sec_client.get("/api/v1/auth/me", headers=headers_a)
    assert me_res.status_code == 200
    assert me_res.headers.get("X-Content-Type-Options") == "nosniff"
    assert me_res.headers.get("X-Frame-Options") == "DENY"
    assert me_res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "no-store" in me_res.headers.get("Cache-Control", "")

    # Argon2 hash stored rather than plaintext password
    user_a = db_session.query(User).filter(User.email == "usera@example.com").one()
    assert user_a.hashed_password.startswith("$argon2")
    assert verify_password("StrongPass!123", user_a.hashed_password) is True
    assert verify_password("WrongPass!999", user_a.hashed_password) is False

    # Wrong password and unknown user both yield 401 cleanly
    bad_login = sec_client.post(
        "/api/v1/auth/login",
        json={"email": "usera@example.com", "password": "WrongPassword123!"},
    )
    assert bad_login.status_code == 401

    # Duplicate email returns 409
    dup = sec_client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Dup",
            "email": "usera@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert dup.status_code == 409

    # Tampered / malformed / wrong-secret / alg=none JWTs must be rejected (401)
    assert sec_client.get(
        "/api/v1/auth/me", headers={"Authorization": "Bearer not.a.jwt"}
    ).status_code == 401

    wrong_sig = jwt.encode(
        {
            "sub": str(user_a.id),
            "jti": str(uuid.uuid4()),
            "exp": datetime.now(timezone.utc) + timedelta(minutes=10),
        },
        "completely-wrong-secret-000000000000000000",
        algorithm="HS256",
    )
    assert sec_client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {wrong_sig}"}
    ).status_code == 401

    alg_none = jwt.encode(
        {
            "sub": str(user_a.id),
            "jti": str(uuid.uuid4()),
            "exp": datetime.now(timezone.utc) + timedelta(minutes=10),
        },
        None,
        algorithm="none",
    )
    assert sec_client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {alg_none}"}
    ).status_code == 401

    # Expired JWT must be rejected
    expired_tok = create_access_token(
        subject=str(user_a.id), expires_delta=timedelta(seconds=-5)
    )
    assert sec_client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_tok}"}
    ).status_code == 401

    # Logout immediately revokes active JWT
    logout_res = sec_client.post("/api/v1/auth/logout", headers=headers_a)
    assert logout_res.status_code == 200
    assert sec_client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {token_a}"}
    ).status_code == 401


def test_inactive_user_blocked_and_unauthenticated_endpoints_return_401(
    sec_client: TestClient, db_session: Session
) -> None:
    protected_gets = [
        "/api/v1/documents/",
        "/api/v1/folders",
        "/api/v1/dashboard/overview",
        "/api/v1/dashboard/ai-history",
        "/api/v1/dashboard/timeline",
        "/api/v1/ai-chat/config",
        "/api/v1/ai-research/sessions",
        "/api/v1/ai-workflows",
        "/api/v1/ai-translation/history",
    ]
    for path in protected_gets:
        assert sec_client.get(path).status_code == 401, f"Expected 401 on {path}"

    headers_a, _ = _register_and_auth(sec_client, "disabled@example.com")
    user_a = db_session.query(User).filter(User.email == "disabled@example.com").one()
    user_a.is_active = False
    db_session.commit()

    blocked = sec_client.get("/api/v1/documents/", headers=headers_a)
    assert blocked.status_code in (401, 403)


def test_forgot_password_rate_limiting_enforced(
    sec_client: TestClient, db_session: Session
) -> None:
    headers_a, _ = _register_and_auth(sec_client, "known.reset@example.com")
    assert headers_a

    # Normal password reset keeps neutral identical messages for known and unknown emails
    res_known = sec_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "known.reset@example.com"},
    )
    res_unknown = sec_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "nobody.reset@example.com"},
    )
    assert res_known.status_code == 200
    assert res_unknown.status_code == 200
    assert res_known.json() == res_unknown.json()

    # Same IP + same email limited at 10 attempts
    for _ in range(10):
        res = sec_client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "same.target@example.com"},
        )
        assert res.status_code == 200
    assert sec_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "same.target@example.com"},
    ).status_code == 429

    # Separate per-IP limit (20 total across different emails from same IP)
    AuthService.reset_forgot_password_rate_limit()
    for i in range(20):
        res = sec_client.post(
            "/api/v1/auth/forgot-password",
            json={"email": f"enum{i}@example.com"},
        )
        assert res.status_code == 200
    assert sec_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "enum20@example.com"},
    ).status_code == 429

    # Expired-entry pruning removes stale buckets while keeping active buckets intact
    AuthService.reset_forgot_password_rate_limit()
    now = time.monotonic()
    with AuthService._forgot_password_lock:
        AuthService._forgot_password_attempts["ip_email:1.1.1.1:stale@example.com"] = [
            now - AuthService._FORGOT_PASSWORD_WINDOW_SECONDS - 10
        ]
        AuthService._forgot_password_attempts["ip_email:2.2.2.2:fresh@example.com"] = [
            now - 5
        ]
        removed = AuthService._prune_expired_forgot_password_entries(now)
    assert removed == 1
    assert "ip_email:1.1.1.1:stale@example.com" not in AuthService._forgot_password_attempts
    assert "ip_email:2.2.2.2:fresh@example.com" in AuthService._forgot_password_attempts

    # Preserve 5,000-key hard limit, reject new keys with 429 when full, and NEVER evict active buckets
    assert AuthService._FORGOT_PASSWORD_MAX_KEYS == 5000
    AuthService.reset_forgot_password_rate_limit()
    original_cap = AuthService._FORGOT_PASSWORD_MAX_KEYS
    try:
        AuthService._FORGOT_PASSWORD_MAX_KEYS = 6
        target_ip_email = "ip_email:10.0.0.1:victim@example.com"
        target_ip = "ip:10.0.0.1"

        # Victim bucket reaches 9/10 attempts (adds 2 keys -> size 2)
        for _ in range(9):
            AuthService._enforce_forgot_password_rate_limit(target_ip_email, target_ip)
        assert len(AuthService._forgot_password_attempts) == 2

        # Two more IPs fill remaining 4 slots -> total 6 keys (at capacity)
        for i in (2, 3):
            AuthService._enforce_forgot_password_rate_limit(
                f"ip_email:10.0.0.{i}:u{i}@example.com",
                f"ip:10.0.0.{i}",
            )
        assert len(AuthService._forgot_password_attempts) == 6

        # New IP flood at full capacity is rejected with 429 and does NOT evict target buckets
        with pytest.raises(HTTPException) as cap_exc:
            AuthService._enforce_forgot_password_rate_limit(
                "ip_email:10.0.0.99:attacker@example.com",
                "ip:10.0.0.99",
            )
        assert cap_exc.value.status_code == 429
        assert len(AuthService._forgot_password_attempts) == 6
        assert target_ip_email in AuthService._forgot_password_attempts
        assert target_ip in AuthService._forgot_password_attempts

        # Existing target bucket STILL enforces its counter accurately even when dictionary is full
        AuthService._enforce_forgot_password_rate_limit(target_ip_email, target_ip)
        with pytest.raises(HTTPException) as limit_exc:
            AuthService._enforce_forgot_password_rate_limit(target_ip_email, target_ip)
        assert limit_exc.value.status_code == 429
    finally:
        AuthService._FORGOT_PASSWORD_MAX_KEYS = original_cap
        AuthService.reset_forgot_password_rate_limit()

    # Exercise the real 5,000-key ceiling directly without overriding _FORGOT_PASSWORD_MAX_KEYS
    now = time.monotonic()
    with AuthService._forgot_password_lock:
        for i in range(4998):
            AuthService._forgot_password_attempts[f"ip:192.0.2.{i}"] = [now]
    AuthService._enforce_forgot_password_rate_limit(
        "ip_email:198.51.100.1:final@example.com",
        "ip:198.51.100.1",
    )
    assert len(AuthService._forgot_password_attempts) == 5000
    with pytest.raises(HTTPException) as full_cap_exc:
        AuthService._enforce_forgot_password_rate_limit(
            "ip_email:198.51.100.2:overflow@example.com",
            "ip:198.51.100.2",
        )
    assert full_cap_exc.value.status_code == 429
    assert len(AuthService._forgot_password_attempts) == 5000
    AuthService.reset_forgot_password_rate_limit()


# ---------------------------------------------------------------------------
# 2. Cross-User Authorization Isolation
# ---------------------------------------------------------------------------


def test_cross_user_isolation_across_documents_folders_ai_and_config(
    sec_client: TestClient, db_session: Session
) -> None:
    headers_a, _ = _register_and_auth(sec_client, "owner@example.com", "Owner A")
    headers_b, _ = _register_and_auth(sec_client, "other@example.com", "Other B")

    owner = db_session.query(User).filter(User.email == "owner@example.com").one()

    # User A uploads two PDFs, creates a folder, and saves a BYOK key
    doc_a1 = _upload_pdf(sec_client, headers_a, "secret-a1.pdf")
    doc_a2 = _upload_pdf(sec_client, headers_a, "secret-a2.pdf")
    doc_id = doc_a1["id"]

    folder_res = sec_client.post(
        "/api/v1/folders",
        headers=headers_a,
        json={"name": "Private Folder"},
    )
    assert folder_res.status_code == 201
    folder_id = folder_res.json()["id"]

    # Put a BYOK key for User A -> User B cannot see configured status or leak key
    put_cfg = sec_client.put(
        "/api/v1/ai-chat/config",
        headers=headers_a,
        json={"api_key": "sk-proj-secretownerkey9988776655"},
    )
    assert put_cfg.status_code == 200
    assert "sk-proj-secretownerkey9988776655" not in put_cfg.text
    assert "no-store" in put_cfg.headers.get("Cache-Control", "")

    b_cfg = sec_client.get("/api/v1/ai-chat/config", headers=headers_b)
    assert b_cfg.status_code == 200
    assert b_cfg.json()["configured"] is False
    assert "sk-proj" not in b_cfg.text

    # Seed User A research session, workflow, and translation history row
    rs = ResearchSession(user_id=owner.id, title="Owner Research")
    db_session.add(rs)
    wf = AiWorkflow(user_id=owner.id, name="Owner Workflow", description="desc")
    db_session.add(wf)
    th = TranslationHistoryRecord(
        user_id=owner.id,
        operation_type="translation",
        document_id=uuid.UUID(doc_id),
        source_filename="secret-a1.pdf",
        target_language="es",
        source_language="en",
        status="completed",
        settings_payload={},
        result_payload={"preview": "hola"},
    )
    db_session.add(th)
    db_session.commit()

    # User B must be denied (404/403) on EVERY User A resource
    assert sec_client.get(f"/api/v1/documents/{doc_id}", headers=headers_b).status_code == 404
    assert sec_client.get(f"/api/v1/documents/{doc_id}/download", headers=headers_b).status_code == 404
    assert sec_client.patch(
        f"/api/v1/documents/{doc_id}",
        headers=headers_b,
        json={"original_filename": "hijacked.pdf"},
    ).status_code == 404
    assert sec_client.post(f"/api/v1/documents/{doc_id}/favorite", headers=headers_b).status_code == 404
    assert sec_client.delete(f"/api/v1/documents/{doc_id}", headers=headers_b).status_code == 404
    assert sec_client.get(
        f"/api/v1/editing/documents/{doc_id}/pages/1/preview", headers=headers_b
    ).status_code == 404

    assert sec_client.patch(
        f"/api/v1/folders/{folder_id}",
        headers=headers_b,
        json={"name": "Hijacked"},
    ).status_code == 404
    assert sec_client.delete(f"/api/v1/folders/{folder_id}", headers=headers_b).status_code == 404

    assert sec_client.get(f"/api/v1/ai-research/sessions/{rs.id}", headers=headers_b).status_code == 404
    assert sec_client.get(f"/api/v1/ai-workflows/{wf.id}", headers=headers_b).status_code == 404
    assert sec_client.get(f"/api/v1/ai-translation/history/{th.id}", headers=headers_b).status_code == 404
    assert sec_client.delete(f"/api/v1/ai-translation/history/{th.id}", headers=headers_b).status_code == 404

    # User B listing endpoints must NOT include User A's documents/sessions/workflows
    assert doc_a2["id"] not in sec_client.get("/api/v1/documents/", headers=headers_b).text
    assert str(rs.id) not in sec_client.get("/api/v1/ai-research/sessions", headers=headers_b).text
    assert str(wf.id) not in sec_client.get("/api/v1/ai-workflows", headers=headers_b).text


# ---------------------------------------------------------------------------
# 3. PDF Upload, Storage Hardening, Path Traversal & Preview Bounds
# ---------------------------------------------------------------------------


def test_pdf_upload_hardening_and_orphan_cleanup(
    sec_client: TestClient, tmp_path: Path
) -> None:
    headers_a, _ = _register_and_auth(sec_client, "uploader@example.com")

    # Reject path traversal and drive-letter colon filenames via HTTP, and NUL bytes directly
    for unsafe_name in ("../escape.pdf", "sub/evil.pdf", "sub\\evil.pdf", "C:evil.pdf"):
        res = sec_client.post(
            "/api/v1/documents/upload",
            headers=headers_a,
            files={"file": (unsafe_name, _create_pdf_bytes(), "application/pdf")},
        )
        assert res.status_code == 400, f"Expected 400 for unsafe filename {unsafe_name!r}"

    with pytest.raises(HTTPException) as exc_info:
        sanitize_pdf_filename("bad\x00.pdf")
    assert exc_info.value.status_code == 400

    # Reject disguised non-PDF and corrupted PDF
    disguised = sec_client.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("malware.pdf", b"MZ\x90\x00fake-executable", "application/pdf")},
    )
    assert disguised.status_code == 400

    corrupt = sec_client.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("broken.pdf", b"%PDF-1.7\ncorrupted-body", "application/pdf")},
    )
    assert corrupt.status_code == 400

    # No orphaned files created on rejected uploads
    assert list(tmp_path.rglob("*")) == [] or all(p.is_dir() for p in tmp_path.rglob("*"))

    # Reject upload_multiple with > 20 files without leaving orphaned files
    too_many = [
        ("files", (f"doc_{i}.pdf", _create_pdf_bytes(f"doc {i}"), "application/pdf"))
        for i in range(21)
    ]
    batch_res = sec_client.post("/api/v1/documents/upload/multiple", headers=headers_a, files=too_many)
    assert batch_res.status_code == 400
    assert all(p.is_dir() for p in tmp_path.rglob("*"))

    # Bounded preview DPI rejects out-of-range DPI
    good = _upload_pdf(sec_client, headers_a, "good.pdf")
    assert sec_client.get(
        f"/api/v1/editing/documents/{good['id']}/pages/1/preview?dpi=1000",
        headers=headers_a,
    ).status_code == 422


# ---------------------------------------------------------------------------
# 4. Log Secret Scrubbing & Dashboard Single-Pass Query Optimization
# ---------------------------------------------------------------------------


def test_logging_filter_scrubs_secrets() -> None:
    sample = (
        "Failed request with Authorization Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig "
        "and api key sk-proj-superSecretToken12345 and fernet gAAAAABp1234567890abcdef12345"
    )
    scrubbed = scrub_sensitive_text(sample)
    assert "sk-proj-superSecretToken12345" not in scrubbed
    assert "eyJhbGciOiJIUzI1NiJ9" not in scrubbed
    assert "gAAAAABp1234567890abcdef12345" not in scrubbed
    assert "sk-***REDACTED***" in scrubbed
    assert "Bearer ***REDACTED***" in scrubbed
    assert "gAAAAA***REDACTED***" in scrubbed

    # Normal diagnostic messages without secrets remain completely intact
    flt = _SensitiveDataFilter()
    normal_record = logging.LogRecord(
        name="app.documents",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Uploaded document id=%s pages=%d",
        args=("doc-123", 4),
        exc_info=None,
    )
    assert flt.filter(normal_record) is True
    assert normal_record.getMessage() == "Uploaded document id=doc-123 pages=4"

    # Formatted log arguments containing sensitive tokens are redacted
    secret_args_record = logging.LogRecord(
        name="app.ai",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Auth header=%s key=%s",
        args=("Bearer my.jwt.token12345", "sk-live-abc123456789"),
        exc_info=None,
    )
    assert flt.filter(secret_args_record) is True
    assert "my.jwt.token12345" not in secret_args_record.getMessage()
    assert "sk-live-abc123456789" not in secret_args_record.getMessage()
    assert "Bearer ***REDACTED***" in secret_args_record.getMessage()
    assert "sk-***REDACTED***" in secret_args_record.getMessage()

    # Exception logging redacts secrets inside traceback while preserving traceback structure
    buf = io.StringIO()
    configure_logging("INFO")
    test_handler = logging.StreamHandler(buf)
    test_handler.setFormatter(
        _RedactingFormatter("%(levelname)s | %(name)s | %(message)s")
    )
    test_handler.addFilter(_SensitiveDataFilter())
    child_logger = logging.getLogger("app.test.redaction")
    child_logger.addHandler(test_handler)
    try:
        try:
            raise RuntimeError(
                "Upstream error with sk-proj-leakInsideException99 and Bearer topSecretTokenValue1"
            )
        except RuntimeError:
            child_logger.exception("Request failed during upstream call")
    finally:
        child_logger.removeHandler(test_handler)

    rendered_log = buf.getvalue()
    assert "Request failed during upstream call" in rendered_log
    assert "RuntimeError" in rendered_log
    assert "sk-proj-leakInsideException99" not in rendered_log
    assert "topSecretTokenValue1" not in rendered_log
    assert "sk-***REDACTED***" in rendered_log
    assert "Bearer ***REDACTED***" in rendered_log


def test_dashboard_overview_collects_ai_activities_once(
    sec_client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers_a, _ = _register_and_auth(sec_client, "perf@example.com")
    user = db_session.query(User).filter(User.email == "perf@example.com").one()
    _upload_pdf(sec_client, headers_a, "perf.pdf")

    calls = 0
    original = DashboardService._collect_ai_activities

    def counted_collect(self, *args, **kwargs):
        nonlocal calls
        calls += 1
        return original(self, *args, **kwargs)

    monkeypatch.setattr(DashboardService, "_collect_ai_activities", counted_collect)
    overview = DashboardService(db_session).get_overview(user)
    assert calls == 1
    assert overview.total_documents == 1
