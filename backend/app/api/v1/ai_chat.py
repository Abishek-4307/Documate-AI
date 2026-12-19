"""Authenticated API endpoints for Phase 11 AI PDF Chat indexing, sessions, and RAG Q&A."""

import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_chat import (
    AiChatStatusResponse,
    AiConfigStatusResponse,
    AskQuestionRequest,
    AskQuestionResponse,
    ChatSessionDetailResponse,
    ChatSessionListResponse,
    ChatSessionSummary,
    CreateChatSessionRequest,
    DocumentIndexRequest,
    DocumentIndexStatusResponse,
    UpsertAiConfigRequest,
)
from app.schemas.auth import MessageResponse
from app.services.ai_chat_service import AiChatService

router = APIRouter(prefix="/ai-chat", tags=["AI PDF Chat"])


@router.get(
    "/status",
    response_model=AiChatStatusResponse,
    summary="Check AI PDF Chat BYOK readiness, models, and vector storage details",
)
def get_ai_chat_status(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AiChatStatusResponse:
    """Return non-sensitive AI model configuration, BYOK status, and vector storage metadata."""
    return AiChatService(db).get_status(current_user)


@router.get(
    "/config",
    response_model=AiConfigStatusResponse,
    summary="Get authenticated user's BYOK AI key configuration status",
)
def get_user_ai_config(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AiConfigStatusResponse:
    """Return whether the authenticated user has configured an OpenAI API key and masked hint."""
    return AiChatService(db).get_user_config_status(current_user)


@router.put(
    "/config",
    response_model=AiConfigStatusResponse,
    summary="Save or update the authenticated user's OpenAI API key (encrypted)",
)
def upsert_user_ai_config(
    payload: UpsertAiConfigRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AiConfigStatusResponse:
    """Encrypt with server AI_ENCRYPTION_KEY and store current_user's OpenAI API key."""
    return AiChatService(db).save_user_config(payload, current_user)


@router.delete(
    "/config",
    response_model=MessageResponse,
    summary="Remove the authenticated user's stored OpenAI API key",
)
def delete_user_ai_config(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Delete the stored OpenAI API key belonging strictly to current_user."""
    AiChatService(db).delete_user_config(current_user)
    return MessageResponse(message="OpenAI API key removed successfully.")


@router.get(
    "/documents/{document_id}/index-status",
    response_model=DocumentIndexStatusResponse,
    summary="Retrieve RAG indexing status for an owned PDF document",
)
def get_document_index_status(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentIndexStatusResponse:
    """Return whether a user's PDF has persisted chunks and embeddings ready for chat."""
    return AiChatService(db).get_document_index_status(document_id, current_user)


@router.post(
    "/documents/{document_id}/index",
    response_model=DocumentIndexStatusResponse,
    summary="Extract text (with OCR fallback) and generate persistent embeddings for a PDF",
)
async def index_document(
    document_id: uuid.UUID,
    payload: DocumentIndexRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentIndexStatusResponse:
    """Index or re-index an owned PDF document for semantic retrieval."""
    req = payload or DocumentIndexRequest()
    return await AiChatService(db).index_document(document_id, req, current_user)


@router.post(
    "/sessions",
    response_model=ChatSessionSummary,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new AI chat session for an owned PDF",
)
def create_chat_session(
    payload: CreateChatSessionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatSessionSummary:
    """Create a persistent conversation bound exclusively to the authenticated user and PDF."""
    return AiChatService(db).create_session(payload, current_user)


@router.get(
    "/sessions",
    response_model=ChatSessionListResponse,
    summary="List chat sessions belonging to the authenticated user",
)
def list_chat_sessions(
    document_id: uuid.UUID | None = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatSessionListResponse:
    """Return user's chat conversations, optionally filtered by owned document_id."""
    return AiChatService(db).list_sessions(current_user, document_id=document_id)


@router.get(
    "/sessions/{session_id}",
    response_model=ChatSessionDetailResponse,
    summary="Retrieve a chat session and its persisted message history",
)
def get_chat_session(
    session_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatSessionDetailResponse:
    """Fetch conversation metadata, ordered messages, and page citations."""
    return AiChatService(db).get_session_detail(session_id, current_user)


@router.delete(
    "/sessions/{session_id}",
    response_model=MessageResponse,
    summary="Delete a chat session without deleting its source PDF",
)
def delete_chat_session(
    session_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Delete an owned chat conversation and its messages while preserving the PDF."""
    AiChatService(db).delete_session(session_id, current_user)
    return MessageResponse(message="Chat session deleted successfully.")


@router.post(
    "/sessions/{session_id}/messages",
    response_model=AskQuestionResponse,
    summary="Ask a question grounded in an owned PDF and persist the Q&A turn",
)
async def ask_chat_question(
    session_id: uuid.UUID,
    payload: AskQuestionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AskQuestionResponse:
    """Retrieve semantic PDF chunks, query the configured LLM cleanly, and save citations."""
    return await AiChatService(db).ask_question(session_id, payload, current_user)
