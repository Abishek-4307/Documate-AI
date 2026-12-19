"""Pydantic schemas for Phase 11 AI PDF Chat indexing, sessions, QA, and citations."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from app.core.config import settings
from app.schemas.ocr import _validate_ocr_language


class AiChatStatusResponse(BaseModel):
    """Non-sensitive AI provider, BYOK readiness, and vector storage status."""

    ai_configured: bool
    user_key_configured: bool
    encryption_configured: bool
    provider: str
    llm_model: str
    embedding_model: str
    embedding_dimensions: int
    vector_storage_backend: str
    pgvector_available: bool
    notes: list[str]


class AiConfigStatusResponse(BaseModel):
    """Per-user BYOK AI key status without exposing raw or encrypted keys."""

    configured: bool
    provider: str = "openai"
    masked_key: str | None = None
    encryption_ready: bool
    llm_model: str
    embedding_model: str
    created_at: datetime | None = None
    updated_at: datetime | None = None


class UpsertAiConfigRequest(BaseModel):
    """Request payload for saving or rotating a user's own OpenAI API key."""

    model_config = ConfigDict(extra="forbid")

    api_key: SecretStr = Field(..., min_length=16, max_length=300)

    @field_validator("api_key")
    @classmethod
    def validate_openai_api_key(cls, value: SecretStr) -> SecretStr:
        raw = value.get_secret_value().strip()
        if not raw:
            raise ValueError("OpenAI API key cannot be empty.")
        if any(ch.isspace() or ord(ch) < 33 or ord(ch) > 126 for ch in raw):
            raise ValueError(
                "API key must contain only visible ASCII characters with no spaces."
            )
        if not raw.startswith("sk-") or len(raw) < 16:
            raise ValueError(
                "Enter a valid OpenAI API key starting with 'sk-'."
            )
        return SecretStr(raw)


class DocumentIndexRequest(BaseModel):
    """Optional parameters when triggering manual PDF RAG indexing."""

    model_config = ConfigDict(extra="forbid")

    force_reindex: bool = False
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)

    @field_validator("ocr_language")
    @classmethod
    def check_ocr_language(cls, value: str) -> str:
        return _validate_ocr_language(value)


class DocumentIndexStatusResponse(BaseModel):
    """Persistent indexing status metadata for an owned PDF document."""

    document_id: uuid.UUID
    document_filename: str
    status: Literal["not_indexed", "processing", "ready", "failed"]
    chunk_count: int = 0
    digital_pages_count: int = 0
    ocr_pages_count: int = 0
    embedding_provider: str | None = None
    embedding_model: str | None = None
    error_message: str | None = None
    indexed_at: datetime | None = None
    updated_at: datetime | None = None
    needs_reindex: bool = False


class SourceCitation(BaseModel):
    """Verified page-grounded citation referencing an actual retrieved document chunk."""

    document_id: uuid.UUID
    document_filename: str
    page_number: int = Field(ge=1)
    page_end: int = Field(ge=1)
    chunk_index: int = Field(ge=0)
    source_type: Literal["digital_text", "ocr"]
    score: float = Field(ge=0.0, le=1.0)
    excerpt: str


class CreateChatSessionRequest(BaseModel):
    """Request body to create a new chat session bound to an owned PDF document."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    title: str | None = Field(default=None, max_length=200)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ChatSessionSummary(BaseModel):
    """Summary metadata for a user's document chat conversation."""

    id: uuid.UUID
    document_id: uuid.UUID
    document_filename: str
    title: str
    message_count: int = 0
    created_at: datetime
    updated_at: datetime


class ChatMessageResponse(BaseModel):
    """Single persisted user or assistant message in a document chat session."""

    id: uuid.UUID
    session_id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[SourceCitation] = Field(default_factory=list)
    model_used: str | None = None
    insufficient_evidence: bool = False
    created_at: datetime


class ChatSessionDetailResponse(BaseModel):
    """Full chat session metadata alongside ordered persisted message history."""

    session: ChatSessionSummary
    messages: list[ChatMessageResponse]


class ChatSessionListResponse(BaseModel):
    """List of chat sessions belonging exclusively to the authenticated user."""

    sessions: list[ChatSessionSummary]
    total: int


class AskQuestionRequest(BaseModel):
    """Question submission payload for RAG Q&A inside a chat session."""

    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=1, max_length=8000)
    top_k: int = Field(default=5, ge=1, le=10)

    @field_validator("question")
    @classmethod
    def validate_question(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Question cannot be empty.")
        if len(cleaned) > settings.AI_CHAT_MAX_QUESTION_CHARS:
            raise ValueError(
                f"Question exceeds maximum length of {settings.AI_CHAT_MAX_QUESTION_CHARS} characters."
            )
        return cleaned


class AskQuestionResponse(BaseModel):
    """Completed Q&A turn returning the updated session, question, and cited answer."""

    session: ChatSessionSummary
    user_message: ChatMessageResponse
    assistant_message: ChatMessageResponse
