"""Authenticated API endpoints for Phase 14 Task 2 Multi-Document Research."""

import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_report_generation import (
    GeneratedResearchReportResponse,
    GenerateResearchReportRequest,
    ResearchReportListResponse,
)
from app.schemas.ai_research import (
    AskResearchQuestionRequest,
    AskResearchQuestionResponse,
    AttachResearchDocumentsRequest,
    ResearchMessageListResponse,
    ResearchSessionCreateRequest,
    ResearchSessionDetailResponse,
    ResearchSessionListResponse,
    ResearchSessionStatus,
    ResearchSessionSummary,
    ResearchSessionUpdateRequest,
    SortOrderType,
)
from app.schemas.auth import MessageResponse
from app.services.ai_report_synthesis_service import AiReportSynthesisService
from app.services.ai_research_service import AiResearchService

router = APIRouter(prefix="/ai-research", tags=["AI Multi-Document Research"])


@router.post(
    "/sessions",
    response_model=ResearchSessionDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a multi-document research session for 2-10 owned PDFs",
)
def create_research_session(
    payload: ResearchSessionCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionDetailResponse:
    """Create a persistent multi-document research session scoped strictly to current_user."""
    return AiResearchService(db).create_session(payload, current_user)


@router.get(
    "/sessions",
    response_model=ResearchSessionListResponse,
    summary="List paginated multi-document research sessions for the current user",
)
def list_research_sessions(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    document_id: uuid.UUID | None = Query(default=None),
    status_filter: ResearchSessionStatus | None = Query(default=None, alias="status"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionListResponse:
    """Return user's research sessions ordered by recent activity."""
    return AiResearchService(db).list_sessions(
        current_user=current_user,
        page=page,
        page_size=page_size,
        document_id=document_id,
        status_filter=status_filter,
    )


@router.get(
    "/sessions/{session_id}",
    response_model=ResearchSessionDetailResponse,
    summary="Retrieve a multi-document research session and its attached PDFs",
)
def get_research_session(
    session_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionDetailResponse:
    """Fetch owned session metadata, attached PDFs, and indexing availability."""
    return AiResearchService(db).get_session_detail(session_id, current_user)


@router.patch(
    "/sessions/{session_id}",
    response_model=ResearchSessionSummary,
    summary="Rename or update status of a multi-document research session",
)
def update_research_session(
    session_id: uuid.UUID,
    payload: ResearchSessionUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionSummary:
    """Rename or archive/reactivate an owned research session."""
    return AiResearchService(db).update_session(session_id, payload, current_user)


@router.delete(
    "/sessions/{session_id}",
    response_model=MessageResponse,
    summary="Delete a multi-document research session without deleting its PDFs",
)
def delete_research_session(
    session_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Delete an owned research session, its document links, and its message history."""
    AiResearchService(db).delete_session(session_id, current_user)
    return MessageResponse(message="Research session deleted successfully.")


@router.post(
    "/sessions/{session_id}/documents",
    response_model=ResearchSessionDetailResponse,
    summary="Attach additional owned PDF documents to a research session",
)
def attach_research_documents(
    session_id: uuid.UUID,
    payload: AttachResearchDocumentsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionDetailResponse:
    """Attach 1-10 total owned PDFs atomically to an existing research session."""
    return AiResearchService(db).attach_documents(session_id, payload, current_user)


@router.delete(
    "/sessions/{session_id}/documents/{document_id}",
    response_model=ResearchSessionDetailResponse,
    summary="Detach a PDF document from a research session without deleting the PDF",
)
def detach_research_document(
    session_id: uuid.UUID,
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchSessionDetailResponse:
    """Remove a PDF association from the session while preserving PDFs and history."""
    return AiResearchService(db).detach_document(session_id, document_id, current_user)


@router.get(
    "/sessions/{session_id}/messages",
    response_model=ResearchMessageListResponse,
    summary="Retrieve paginated messages and lifecycle-safe citations for a session",
)
def list_research_messages(
    session_id: uuid.UUID,
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    sort_order: SortOrderType = Query(default="asc"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchMessageListResponse:
    """Return paginated messages with read-time sanitized citation provenance."""
    return AiResearchService(db).list_messages(
        session_id=session_id,
        current_user=current_user,
        page=page,
        page_size=page_size,
        sort_order=sort_order,
    )


@router.post(
    "/sessions/{session_id}/messages",
    response_model=AskResearchQuestionResponse,
    summary="Ask a standard or deep multi-step reasoning question across attached PDFs",
)
async def ask_research_question(
    session_id: uuid.UUID,
    payload: AskResearchQuestionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AskResearchQuestionResponse:
    """Retrieve across active session PDFs, synthesize grounded answer, and save turn."""
    return await AiResearchService(db).ask_question(session_id, payload, current_user)


@router.post(
    "/sessions/{session_id}/reports",
    response_model=GeneratedResearchReportResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Synthesize evidence across session PDFs and generate a searchable report PDF",
)
async def generate_research_report(
    session_id: uuid.UUID,
    payload: GenerateResearchReportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GeneratedResearchReportResponse:
    """Plan, retrieve evidence, synthesize report content, render Unicode PDF, and persist."""
    return await AiReportSynthesisService(db).generate_report(
        session_id=session_id,
        payload=payload,
        current_user=current_user,
    )


@router.get(
    "/sessions/{session_id}/reports",
    response_model=ResearchReportListResponse,
    summary="List paginated generated PDF reports for an owned research session",
)
def list_research_reports(
    session_id: uuid.UUID,
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchReportListResponse:
    """List session report records with live availability checks for outputs and sources."""
    return AiReportSynthesisService(db).list_session_reports(
        session_id=session_id,
        current_user=current_user,
        page=page,
        page_size=page_size,
    )
