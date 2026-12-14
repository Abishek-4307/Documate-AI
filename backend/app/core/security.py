"""Security primitives: Argon2 hashing, JWT tokens, revocation, and login rate limiting."""

from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import hashlib
import secrets
from threading import Lock
from typing import Any
import uuid

import jwt
from jwt import InvalidTokenError
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import settings

password_hasher = PasswordHash((Argon2Hasher(),))


class SecurityConfigError(RuntimeError):
    """Raised when required authentication security configuration is missing."""


class TokenError(Exception):
    """Raised when an access token is invalid, expired, malformed, or revoked."""


def get_signing_secret() -> str:
    """Return the configured JWT signing secret or fail safely without hardcoded fallbacks."""
    secret = settings.SECRET_KEY.strip()
    if not secret:
        raise SecurityConfigError(
            "SECRET_KEY is not configured in environment settings."
        )
    return secret


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2."""
    return password_hasher.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a stored Argon2 hash."""
    if not plain_password or not hashed_password:
        return False
    return password_hasher.verify(plain_password, hashed_password)


def hash_reset_token(raw_token: str) -> str:
    """Hash a single-use password reset token with SHA-256 before storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_password_reset_token() -> tuple[str, str, datetime]:
    """Generate a cryptographically secure reset token, its SHA-256 hash, and UTC expiry."""
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_reset_token(raw_token)
    expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=settings.PASSWORD_RESET_TOKEN_EXPIRE_MINUTES
    )
    return raw_token, token_hash, expires_at


class TokenRevocationStore:
    """Thread-safe in-memory JTI revocation list for logged-out short-lived JWTs.

    Note: In a multi-worker deployment, replace this store with a shared Redis backend.
    """

    def __init__(self) -> None:
        self._revoked: dict[str, float] = {}
        self._lock = Lock()

    def revoke(self, jti: str, expires_at_ts: float) -> None:
        """Record a token JTI until its natural expiration timestamp."""
        now_ts = datetime.now(timezone.utc).timestamp()
        with self._lock:
            self._prune_expired_locked(now_ts)
            if expires_at_ts > now_ts:
                self._revoked[jti] = expires_at_ts

    def is_revoked(self, jti: str) -> bool:
        """Return True if the token JTI has been explicitly revoked."""
        now_ts = datetime.now(timezone.utc).timestamp()
        with self._lock:
            self._prune_expired_locked(now_ts)
            return jti in self._revoked

    def clear(self) -> None:
        """Clear all revoked entries (for isolated tests)."""
        with self._lock:
            self._revoked.clear()

    def _prune_expired_locked(self, now_ts: float) -> None:
        expired = [k for k, exp_ts in self._revoked.items() if exp_ts <= now_ts]
        for key in expired:
            del self._revoked[key]


class LoginRateLimiter:
    """Sliding-window failed-login rate limiter keyed by client IP and email."""

    def __init__(self) -> None:
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def is_blocked(self, key: str) -> bool:
        """Return True if the key has exceeded allowed failed attempts within the window."""
        now_ts = datetime.now(timezone.utc).timestamp()
        window = settings.AUTH_LOCKOUT_WINDOW_SECONDS
        with self._lock:
            attempts = self._failures[key]
            while attempts and (now_ts - attempts[0]) > window:
                attempts.popleft()
            return len(attempts) >= settings.AUTH_MAX_LOGIN_ATTEMPTS

    def record_failure(self, key: str) -> None:
        """Record a failed login attempt for the given key."""
        now_ts = datetime.now(timezone.utc).timestamp()
        window = settings.AUTH_LOCKOUT_WINDOW_SECONDS
        with self._lock:
            attempts = self._failures[key]
            while attempts and (now_ts - attempts[0]) > window:
                attempts.popleft()
            attempts.append(now_ts)

    def reset(self, key: str) -> None:
        """Clear recorded failed attempts after a successful login."""
        with self._lock:
            self._failures.pop(key, None)

    def clear_all(self) -> None:
        """Clear all tracked attempts (for isolated tests)."""
        with self._lock:
            self._failures.clear()


token_revocation_store = TokenRevocationStore()
login_rate_limiter = LoginRateLimiter()


def create_access_token(
    subject: str,
    expires_delta: timedelta | None = None,
) -> tuple[str, int]:
    """Create a signed short-lived JWT access token and return (token, expires_in_seconds)."""
    secret = get_signing_secret()
    now = datetime.now(timezone.utc)
    delta = expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    expire = now + delta

    payload: dict[str, Any] = {
        "sub": subject,
        "type": "access",
        "jti": uuid.uuid4().hex,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    token = jwt.encode(payload, secret, algorithm=settings.JWT_ALGORITHM)
    return token, int(delta.total_seconds())


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate a JWT access token's signature, expiration, type, and revocation."""
    if not token or not isinstance(token, str):
        raise TokenError("Missing or malformed access token.")

    secret = get_signing_secret()
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[settings.JWT_ALGORITHM],
            options={"require": ["sub", "exp", "iat", "type", "jti"]},
        )
    except InvalidTokenError as exc:
        raise TokenError("Invalid or expired access token.") from exc

    if payload.get("type") != "access":
        raise TokenError("Invalid token type.")

    jti = payload.get("jti")
    if not isinstance(jti, str) or token_revocation_store.is_revoked(jti):
        raise TokenError("Token has been revoked.")

    return payload
