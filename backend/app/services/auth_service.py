"""Authentication, password recovery, and user profile business logic."""

from datetime import datetime, timezone
import logging

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import (
    SecurityConfigError,
    create_access_token,
    decode_access_token,
    generate_password_reset_token,
    hash_password,
    hash_reset_token,
    login_rate_limiter,
    token_revocation_store,
    verify_password,
)
from app.models.user import User
from app.repositories.user_repository import UserRepository
from app.schemas.auth import (
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserResponse,
)
from app.schemas.user import UserProfileUpdate

logger = logging.getLogger(__name__)


class AuthService:
    """Coordinates user registration, login, logout, password recovery, and profile updates."""

    def __init__(self, db: Session | None) -> None:
        self.repo = UserRepository(db) if db is not None else None

    def register_user(self, payload: RegisterRequest) -> User:
        """Register a new user after checking duplicate email and hashing password."""
        existing = self.repo.get_by_email(payload.email)
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists.",
            )

        hashed = hash_password(payload.password)
        try:
            user = self.repo.create(
                full_name=payload.full_name,
                email=payload.email,
                hashed_password=hashed,
            )
        except IntegrityError as exc:
            self.repo.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists.",
            ) from exc

        logger.info("Registered new user account id=%s", user.id)
        return user

    def login_user(self, payload: LoginRequest, client_ip: str) -> TokenResponse:
        """Verify user credentials, enforce rate limiting, and issue a short-lived JWT."""
        rate_key = f"{client_ip}:{payload.email}"
        if login_rate_limiter.is_blocked(rate_key):
            logger.warning("Blocked login attempt due to rate limit for ip=%s", client_ip)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Please try again later.",
            )

        user = self.repo.get_by_email(payload.email)
        if user is None or not verify_password(payload.password, user.hashed_password):
            login_rate_limiter.record_failure(rate_key)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
            )

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This user account is inactive.",
            )

        try:
            access_token, expires_in = create_access_token(subject=str(user.id))
        except SecurityConfigError as exc:
            logger.error("Authentication token signing misconfiguration: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Authentication service is not properly configured.",
            ) from exc

        login_rate_limiter.reset(rate_key)
        logger.info("Authenticated user id=%s", user.id)

        return TokenResponse(
            access_token=access_token,
            token_type="bearer",
            expires_in=expires_in,
            user=UserResponse.model_validate(user),
        )

    def logout_token(self, token: str | None) -> None:
        """Revoke the presented JWT access token JTI if valid."""
        if not token:
            return

        try:
            payload = decode_access_token(token)
        except Exception:
            return

        jti = payload.get("jti")
        exp = payload.get("exp")
        if isinstance(jti, str) and isinstance(exp, (int, float)):
            token_revocation_store.revoke(jti, float(exp))

    def request_password_reset(
        self, payload: ForgotPasswordRequest
    ) -> ForgotPasswordResponse:
        """Generate and store a hashed single-use reset token without leaking email existence."""
        user = self.repo.get_by_email(payload.email)
        if user is not None and user.is_active:
            _, token_hash, expires_at = generate_password_reset_token()
            self.repo.set_password_reset_token(user, token_hash, expires_at)
            logger.info("Password reset token generated for user id=%s", user.id)

        if settings.EMAIL_DELIVERY_ENABLED:
            message = (
                "If an account with that email exists, password reset instructions have been sent."
            )
        else:
            message = (
                "If an account with that email exists, a reset request has been prepared. "
                "Email delivery is not configured yet."
            )

        return ForgotPasswordResponse(
            message=message,
            email_delivery_configured=settings.EMAIL_DELIVERY_ENABLED,
        )

    def reset_password(self, payload: ResetPasswordRequest) -> None:
        """Verify a single-use reset token, check expiry, and update password hash."""
        token_hash = hash_reset_token(payload.token)
        user = self.repo.get_by_reset_token_hash(token_hash)

        if user is None or not user.is_active or user.password_reset_expires_at is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or expired password reset token.",
            )

        expires_at = user.password_reset_expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        if expires_at <= datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or expired password reset token.",
            )

        new_hash = hash_password(payload.new_password)
        self.repo.complete_password_reset(user, new_hash)
        logger.info("Password reset completed for user id=%s", user.id)

    def update_user_profile(
        self, current_user: User, payload: UserProfileUpdate
    ) -> User:
        """Update permitted profile fields for the authenticated user."""
        return self.repo.update_full_name(current_user, payload.full_name)

