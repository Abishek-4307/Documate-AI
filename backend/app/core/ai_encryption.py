"""Authenticated Fernet encryption helpers for per-user BYOK AI API keys."""

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings


class AiEncryptionConfigError(RuntimeError):
    """Raised when AI_ENCRYPTION_KEY is missing or not a valid Fernet key."""


class AiKeyDecryptionError(RuntimeError):
    """Raised when a stored encrypted API key fails authenticated decryption."""


def _get_fernet() -> Fernet:
    """Instantiate a Fernet cipher strictly from backend AI_ENCRYPTION_KEY."""
    raw_key = settings.AI_ENCRYPTION_KEY.strip()
    if not raw_key:
        raise AiEncryptionConfigError(
            "Server encryption key is not configured. Set AI_ENCRYPTION_KEY in backend/.env."
        )
    try:
        return Fernet(raw_key.encode("ascii"))
    except (ValueError, TypeError, UnicodeEncodeError) as exc:
        raise AiEncryptionConfigError(
            "Server AI_ENCRYPTION_KEY is invalid; it must be a 32-byte url-safe base64 Fernet key."
        ) from exc


def is_encryption_configured() -> bool:
    """Return True only when backend AI_ENCRYPTION_KEY is a valid Fernet key."""
    try:
        _get_fernet()
        return True
    except AiEncryptionConfigError:
        return False


def encrypt_user_api_key(plaintext_api_key: str) -> str:
    """Encrypt a user's OpenAI API key with authenticated Fernet encryption."""
    cleaned = plaintext_api_key.strip()
    if not cleaned:
        raise ValueError("API key cannot be empty.")
    fernet = _get_fernet()
    return fernet.encrypt(cleaned.encode("utf-8")).decode("ascii")


def decrypt_user_api_key(encrypted_token: str) -> str:
    """Decrypt a stored user API key using backend AI_ENCRYPTION_KEY."""
    if not encrypted_token or not isinstance(encrypted_token, str):
        raise AiKeyDecryptionError("Stored API key ciphertext is missing or malformed.")
    fernet = _get_fernet()
    try:
        decrypted = fernet.decrypt(encrypted_token.encode("ascii")).decode("utf-8").strip()
    except (InvalidToken, ValueError, TypeError, UnicodeError) as exc:
        raise AiKeyDecryptionError(
            "Stored API key could not be decrypted. Please re-save your OpenAI API key."
        ) from exc
    if not decrypted:
        raise AiKeyDecryptionError("Decrypted API key is empty.")
    return decrypted


def mask_api_key(plaintext_api_key: str) -> str:
    """Generate a safe display mask (e.g. 'sk-...abcd') without exposing key material."""
    cleaned = plaintext_api_key.strip()
    if len(cleaned) < 12:
        return "****"
    suffix = cleaned[-4:]
    if cleaned.startswith("sk-"):
        return f"sk-...{suffix}"
    return f"****{suffix}"
