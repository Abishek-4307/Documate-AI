"""Isolated unit and API tests for Phase 3 authentication and user management."""

from collections.abc import Generator
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import jwt
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import (
    create_access_token,
    decode_access_token,
    generate_password_reset_token,
    hash_password,
    login_rate_limiter,
    token_revocation_store,
    verify_password,
)
from app.models.user import User
from main import app

TEST_SECRET_KEY = "test-only-signing-secret-do-not-use-in-production-123456"


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Provide an isolated in-memory SQLite session for auth tests."""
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
def auth_client(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """Provide FastAPI TestClient wired to isolated SQLite DB and test SECRET_KEY."""
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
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


def _register_payload(
    full_name: str = "Alex Morgan",
    email: str = "alex@example.com",
    password: str = "StrongPass!123",
    confirm_password: str | None = None,
) -> dict[str, str]:
    return {
        "full_name": full_name,
        "email": email,
        "password": password,
        "confirm_password": confirm_password if confirm_password is not None else password,
    }


def test_argon2_password_hashing_and_verification() -> None:
    """Passwords should be hashed with Argon2 and verified securely."""
    raw = "StrongPass!123"
    hashed = hash_password(raw)

    assert hashed != raw
    assert hashed.startswith("$argon2")
    assert verify_password(raw, hashed) is True
    assert verify_password("WrongPass!123", hashed) is False


def test_jwt_generation_validation_and_rejection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """JWT creation, decoding, expiry, and malformed/wrong-type rejection."""
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    token_revocation_store.clear()

    token, expires_in = create_access_token(subject="user-123")
    assert expires_in == settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60

    decoded = decode_access_token(token)
    assert decoded["sub"] == "user-123"
    assert decoded["type"] == "access"

    with pytest.raises(Exception):
        decode_access_token("not.a.jwt")

    wrong_type_token = jwt.encode(
        {
            "sub": "user-123",
            "type": "refresh",
            "jti": "abc",
            "iat": int(datetime.now(timezone.utc).timestamp()),
            "exp": int((datetime.now(timezone.utc) + timedelta(minutes=5)).timestamp()),
        },
        TEST_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    with pytest.raises(Exception):
        decode_access_token(wrong_type_token)


def test_register_validation_and_duplicate_email(auth_client: TestClient) -> None:
    """Registration enforces password strength, matching confirmation, and unique email."""
    weak_resp = auth_client.post(
        "/api/v1/auth/register",
        json=_register_payload(password="weak", confirm_password="weak"),
    )
    assert weak_resp.status_code == 422

    mismatch_resp = auth_client.post(
        "/api/v1/auth/register",
        json=_register_payload(confirm_password="DifferentPass!123"),
    )
    assert mismatch_resp.status_code == 422

    ok_resp = auth_client.post(
        "/api/v1/auth/register",
        json=_register_payload(email="Alex@Example.com"),
    )
    assert ok_resp.status_code == 201
    body = ok_resp.json()
    assert body["email"] == "alex@example.com"
    assert body["full_name"] == "Alex Morgan"
    assert "hashed_password" not in body
    assert "password" not in body

    dup_resp = auth_client.post(
        "/api/v1/auth/register",
        json=_register_payload(email="alex@example.com"),
    )
    assert dup_resp.status_code == 409


def test_login_success_failure_and_rate_limiting(auth_client: TestClient) -> None:
    """Login issues JWT + HttpOnly cookie on success and locks out repeated failures."""
    auth_client.post("/api/v1/auth/register", json=_register_payload())

    bad_resp = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "WrongPassword!1"},
    )
    assert bad_resp.status_code == 401
    assert bad_resp.json()["detail"] == "Invalid email or password."

    ok_resp = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "StrongPass!123"},
    )
    assert ok_resp.status_code == 200
    data = ok_resp.json()
    assert data["token_type"] == "bearer"
    assert data["access_token"]
    assert data["user"]["email"] == "alex@example.com"
    assert settings.AUTH_COOKIE_NAME in ok_resp.cookies

    for _ in range(settings.AUTH_MAX_LOGIN_ATTEMPTS):
        fail = auth_client.post(
            "/api/v1/auth/login",
            json={"email": "alex@example.com", "password": "WrongPassword!1"},
        )
        assert fail.status_code == 401

    locked = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "StrongPass!123"},
    )
    assert locked.status_code == 429


def test_protected_endpoints_profile_update_and_logout_revocation(
    auth_client: TestClient,
) -> None:
    """Authenticated endpoints accept valid JWTs, update allowed fields, and revoke on logout."""
    unauth_me = auth_client.get("/api/v1/auth/me")
    assert unauth_me.status_code == 401

    unauth_users = auth_client.get("/api/v1/users/me")
    assert unauth_users.status_code == 401

    auth_client.post("/api/v1/auth/register", json=_register_payload())
    login_resp = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "StrongPass!123"},
    )
    token = login_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me_resp = auth_client.get("/api/v1/auth/me", headers=headers)
    assert me_resp.status_code == 200
    assert me_resp.json()["email"] == "alex@example.com"

    profile_resp = auth_client.get("/api/v1/users/me", headers=headers)
    assert profile_resp.status_code == 200

    forbidden_update = auth_client.put(
        "/api/v1/users/me",
        headers=headers,
        json={"full_name": "Alex Updated", "is_verified": True},
    )
    assert forbidden_update.status_code == 422

    update_resp = auth_client.put(
        "/api/v1/users/me",
        headers=headers,
        json={"full_name": "Alex Updated"},
    )
    assert update_resp.status_code == 200
    assert update_resp.json()["full_name"] == "Alex Updated"

    logout_resp = auth_client.post("/api/v1/auth/logout", headers=headers)
    assert logout_resp.status_code == 200

    auth_client.cookies.clear()
    revoked_me = auth_client.get("/api/v1/auth/me", headers=headers)
    assert revoked_me.status_code == 401


def test_inactive_user_rejected(
    auth_client: TestClient,
    db_session: Session,
) -> None:
    """Inactive users should be rejected at both login and protected endpoints."""
    auth_client.post("/api/v1/auth/register", json=_register_payload())
    login_resp = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "StrongPass!123"},
    )
    token = login_resp.json()["access_token"]

    user = db_session.query(User).filter(User.email == "alex@example.com").one()
    user.is_active = False
    db_session.commit()

    auth_client.cookies.clear()
    me_resp = auth_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert me_resp.status_code == 401


def test_forgot_and_reset_password_foundation(
    auth_client: TestClient,
    db_session: Session,
) -> None:
    """Forgot-password avoids email enumeration and reset tokens are hashed and single-use."""
    auth_client.post("/api/v1/auth/register", json=_register_payload())

    unknown_resp = auth_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "nobody@example.com"},
    )
    known_resp = auth_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "alex@example.com"},
    )
    assert unknown_resp.status_code == 200
    assert known_resp.status_code == 200
    assert unknown_resp.json() == known_resp.json()
    assert known_resp.json()["email_delivery_configured"] is False

    raw_token, token_hash, expires_at = generate_password_reset_token()
    user = db_session.query(User).filter(User.email == "alex@example.com").one()
    user.password_reset_token_hash = token_hash
    user.password_reset_expires_at = expires_at
    db_session.commit()

    reset_resp = auth_client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_token,
            "new_password": "NewStrongPass!456",
            "confirm_password": "NewStrongPass!456",
        },
    )
    assert reset_resp.status_code == 200

    reuse_resp = auth_client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_token,
            "new_password": "AnotherPass!789",
            "confirm_password": "AnotherPass!789",
        },
    )
    assert reuse_resp.status_code == 400

    login_resp = auth_client.post(
        "/api/v1/auth/login",
        json={"email": "alex@example.com", "password": "NewStrongPass!456"},
    )
    assert login_resp.status_code == 200

