"""Application settings loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized application configuration with environment separation."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    APP_NAME: str = Field(default="DocuMate AI")
    APP_VERSION: str = Field(default="0.1.0")
    ENVIRONMENT: Literal["development", "staging", "production"] = Field(
        default="development"
    )
    DEBUG: bool = Field(default=False)
    LOG_LEVEL: str = Field(default="INFO")

    # Security & CORS
    SECRET_KEY: str = Field(default="")
    ALLOWED_ORIGINS: str = Field(default="http://localhost:5173")
    JWT_ALGORITHM: str = Field(default="HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=30, ge=1, le=1440)
    PASSWORD_RESET_TOKEN_EXPIRE_MINUTES: int = Field(default=30, ge=5, le=120)
    AUTH_COOKIE_NAME: str = Field(default="documate_access_token")
    AUTH_COOKIE_SECURE: bool | None = Field(default=None)
    AUTH_COOKIE_SAMESITE: Literal["lax", "strict", "none"] = Field(default="lax")
    AUTH_MAX_LOGIN_ATTEMPTS: int = Field(default=5, ge=1, le=50)
    AUTH_LOCKOUT_WINDOW_SECONDS: int = Field(default=300, ge=30, le=3600)
    EMAIL_DELIVERY_ENABLED: bool = Field(default=False)

    # Database (Local PostgreSQL or Supabase PostgreSQL)
    DATABASE_URL: str = Field(default="")
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=50)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=100)
    DB_POOL_TIMEOUT: int = Field(default=30, ge=1, le=120)
    DB_POOL_RECYCLE: int = Field(default=1800, ge=60)
    DB_ECHO: bool = Field(default=False)

    # Document Upload & Local Storage
    MAX_UPLOAD_SIZE_MB: int = Field(default=25, ge=1, le=200)
    MAX_PDF_PAGES: int = Field(default=500, ge=1, le=10000)
    DOCUMENT_STORAGE_PATH: str = Field(default="storage/documents")

    # OCR & Document Scanning (Phase 10)
    OCR_DEFAULT_DPI: int = Field(default=200, ge=100, le=400)
    OCR_MAX_DPI: int = Field(default=300, ge=150, le=400)
    OCR_MAX_IMAGE_DIMENSION: int = Field(default=10000, ge=1000, le=20000)
    OCR_MAX_IMAGE_PIXELS: int = Field(default=40_000_000, ge=1_000_000, le=100_000_000)
    OCR_PAGE_TEXT_MIN_CHARS: int = Field(default=25, ge=0, le=500)
    TESSERACT_CMD: str = Field(default="")

    # AI Provider & RAG Settings (Phase 11 — BYOK)
    AI_PROVIDER: Literal["openai"] = Field(default="openai")
    AI_ENCRYPTION_KEY: str = Field(default="", repr=False)
    AI_BASE_URL: str = Field(default="https://api.openai.com/v1")
    AI_LLM_MODEL: str = Field(default="gpt-4o-mini")
    AI_EMBEDDING_MODEL: str = Field(default="text-embedding-3-small")
    AI_EMBEDDING_DIMENSIONS: int = Field(default=1536, ge=64, le=4096)
    AI_REQUEST_TIMEOUT_SECONDS: float = Field(default=45.0, ge=5.0, le=300.0)
    AI_MAX_OUTPUT_TOKENS: int = Field(default=900, ge=64, le=4096)
    AI_TEMPERATURE: float = Field(default=0.1, ge=0.0, le=1.0)
    AI_CHUNK_SIZE_CHARS: int = Field(default=1100, ge=200, le=4000)
    AI_CHUNK_OVERLAP_CHARS: int = Field(default=180, ge=0, le=1000)
    AI_TOP_K_CHUNKS: int = Field(default=5, ge=1, le=20)
    AI_MIN_SIMILARITY_SCORE: float = Field(default=0.18, ge=0.0, le=1.0)
    AI_CHAT_HISTORY_TURNS: int = Field(default=6, ge=0, le=20)
    AI_CHAT_MAX_QUESTION_CHARS: int = Field(default=2000, ge=50, le=8000)
    AI_MAX_CHUNKS_PER_DOCUMENT: int = Field(default=1200, ge=50, le=5000)
    AI_CHAT_RATE_LIMIT_REQUESTS: int = Field(default=20, ge=1, le=300)
    AI_CHAT_RATE_LIMIT_WINDOW_SECONDS: int = Field(default=60, ge=10, le=3600)

    # AI Multi-Step Reasoning Settings (Phase 14 Task 3)
    AI_REASONING_MAX_STEPS: int = Field(default=5, ge=1, le=8)
    AI_REASONING_MAX_SUBQUESTIONS: int = Field(default=5, ge=1, le=8)
    AI_REASONING_MAX_RETRIEVAL_ATTEMPTS_PER_STEP: int = Field(default=2, ge=1, le=3)
    AI_REASONING_MAX_TOTAL_CHUNKS: int = Field(default=24, ge=5, le=40)
    AI_REASONING_MAX_CONTEXT_CHARS: int = Field(default=20000, ge=4000, le=36000)
    AI_REASONING_MAX_LLM_CALLS: int = Field(default=6, ge=2, le=12)
    AI_REASONING_MAX_EXECUTION_SECONDS: float = Field(default=90.0, ge=10.0, le=240.0)

    # AI Document Synthesis & PDF Report Generation (Phase 14 Task 4)
    AI_REPORT_MAX_SECTIONS: int = Field(default=20, ge=2, le=20)
    AI_REPORT_MAX_PAGES: int = Field(default=100, ge=5, le=100)
    AI_REPORT_MAX_CONTENT_CHARS: int = Field(default=120000, ge=5000, le=300000)
    AI_REPORT_MAX_TABLE_ROWS: int = Field(default=40, ge=2, le=80)
    AI_REPORT_MAX_TABLE_COLS: int = Field(default=8, ge=2, le=12)
    AI_REPORT_MAX_INSTRUCTIONS_CHARS: int = Field(default=2000, ge=20, le=5000)
    AI_REPORT_MAX_AI_CALLS: int = Field(default=5, ge=2, le=10)
    AI_REPORT_MAX_EXECUTION_SECONDS: float = Field(default=120.0, ge=15.0, le=300.0)

    # AI Workflow Automation Engine Settings (Phase 14 Task 5)
    AI_WORKFLOW_MAX_STEPS: int = Field(default=6, ge=1, le=12)
    AI_WORKFLOW_MAX_EXECUTION_SECONDS: float = Field(default=180.0, ge=15.0, le=600.0)
    AI_WORKFLOW_MAX_AI_CALLS: int = Field(default=10, ge=2, le=30)
    AI_WORKFLOW_MAX_CONCURRENT_PER_USER: int = Field(default=2, ge=1, le=10)
    AI_WORKFLOW_MAX_RETRIES: int = Field(default=1, ge=0, le=3)
    AI_WORKFLOW_MAX_OUTPUT_CHARS: int = Field(default=50000, ge=2000, le=200000)
    AI_WORKFLOW_MAX_CONFIG_BYTES: int = Field(default=16384, ge=1024, le=65536)

    @field_validator("ENVIRONMENT", mode="before")
    @classmethod
    def normalize_environment(cls, value: str) -> str:
        """Normalize environment strings to lowercase."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @property
    def is_production(self) -> bool:
        """Return True when running in production mode."""
        return self.ENVIRONMENT == "production"

    @property
    def cookie_secure(self) -> bool:
        """Use Secure cookies in production unless explicitly overridden."""
        if self.AUTH_COOKIE_SECURE is not None:
            return self.AUTH_COOKIE_SECURE
        return self.is_production

    @property
    def cors_origins(self) -> list[str]:
        """Parse comma-separated CORS origins, disallowing wildcards with credentials."""
        if not self.ALLOWED_ORIGINS:
            return []
        origins = [
            origin.strip().rstrip("/")
            for origin in self.ALLOWED_ORIGINS.split(",")
            if origin.strip()
        ]
        if self.is_production:
            return [origin for origin in origins if origin != "*"]
        return origins

    @property
    def normalized_database_url(self) -> str:
        """Normalize postgres:// URLs (e.g., Supabase/Render) for SQLAlchemy."""
        url = self.DATABASE_URL.strip()
        if url.startswith("postgres://"):
            return "postgresql://" + url[len("postgres://") :]
        return url

    @property
    def max_upload_size_bytes(self) -> int:
        """Return maximum allowed PDF file size in bytes."""
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def storage_root(self) -> Path:
        """Resolve document storage root outside the public frontend directory."""
        backend_dir = Path(__file__).resolve().parents[2]
        configured = Path(self.DOCUMENT_STORAGE_PATH)
        if configured.is_absolute():
            return configured
        return (backend_dir / configured).resolve()

    @property
    def normalized_ai_base_url(self) -> str:
        """Normalize the configured AI API base URL without trailing slashes."""
        url = self.AI_BASE_URL.strip().rstrip("/")
        return url or "https://api.openai.com/v1"

    @property
    def ai_models_configured(self) -> bool:
        """Return True when LLM and embedding model names are non-empty."""
        return bool(self.AI_LLM_MODEL.strip() and self.AI_EMBEDDING_MODEL.strip())


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()


settings = get_settings()
