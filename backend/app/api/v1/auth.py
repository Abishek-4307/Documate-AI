"""Authentication endpoints for registration, login, logout, and password recovery."""

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import extract_access_token, get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import (
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserResponse,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _set_auth_cookie(response: Response, token: str, max_age: int) -> None:
    """Set HttpOnly authentication cookie with environment-aware Secure and SameSite flags."""
    cookie_kwargs: dict[str, object] = {
        "key": settings.AUTH_COOKIE_NAME,
        "value": token,
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": settings.AUTH_COOKIE_SAMESITE,
        "max_age": max_age,
        "path": "/",
    }
    if settings.normalized_cookie_domain:
        cookie_kwargs["domain"] = settings.normalized_cookie_domain
    response.set_cookie(**cookie_kwargs)


def _clear_auth_cookie(response: Response) -> None:
    """Clear the HttpOnly authentication cookie on logout."""
    cookie_kwargs: dict[str, object] = {
        "key": settings.AUTH_COOKIE_NAME,
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": settings.AUTH_COOKIE_SAMESITE,
        "path": "/",
    }
    if settings.normalized_cookie_domain:
        cookie_kwargs["domain"] = settings.normalized_cookie_domain
    response.delete_cookie(**cookie_kwargs)


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user account",
)
def register(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
) -> UserResponse:
    """Create a new user account with Argon2 password hashing."""
    user = AuthService(db).register_user(payload)
    return UserResponse.model_validate(user)


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Authenticate user and issue JWT",
)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Verify credentials, set HttpOnly access cookie, and return JWT token metadata."""
    client_ip = request.client.host if request.client else "unknown"
    token_response = AuthService(db).login_user(payload, client_ip=client_ip)
    _set_auth_cookie(
        response,
        token=token_response.access_token,
        max_age=token_response.expires_in,
    )
    return token_response


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Get authenticated user profile",
)
def get_authenticated_user(
    current_user: User = Depends(get_current_user),
) -> UserResponse:
    """Return the currently authenticated user's profile."""
    return UserResponse.model_validate(current_user)


@router.post(
    "/logout",
    response_model=MessageResponse,
    summary="Log out and revoke active access token",
)
def logout(
    response: Response,
    token: str | None = Depends(extract_access_token),
) -> MessageResponse:
    """Revoke the active JWT JTI server-side and clear the HttpOnly cookie."""
    AuthService(None).logout_token(token)
    _clear_auth_cookie(response)
    return MessageResponse(message="Logged out successfully.")


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    summary="Request password recovery",
)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> ForgotPasswordResponse:
    """Generate a single-use hashed reset token without revealing account existence."""
    client_ip = request.client.host if request.client else "unknown"
    return AuthService(db).request_password_reset(payload, client_ip=client_ip)


@router.post(
    "/reset-password",
    response_model=MessageResponse,
    summary="Verify reset token and set a new password",
)
def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Verify a single-use reset token and update the user's password."""
    AuthService(db).reset_password(payload)
    return MessageResponse(message="Password has been reset successfully.")
