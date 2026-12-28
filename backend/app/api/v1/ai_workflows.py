"""Authenticated API endpoints for Phase 14 Task 5 AI Workflow Automation Engine."""

import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_workflow import (
    CreateWorkflowRequest,
    ExecuteWorkflowRequest,
    UpdateWorkflowRequest,
    WorkflowExecutionListResponse,
    WorkflowExecutionProgressResponse,
    WorkflowExecutionResponse,
    WorkflowExecutionStatus,
    WorkflowListResponse,
    WorkflowResponse,
)
from app.schemas.auth import MessageResponse
from app.services.ai_workflow_service import AiWorkflowService

router = APIRouter(prefix="/ai-workflows", tags=["AI Workflows"])


@router.post(
    "",
    response_model=WorkflowResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new sequential AI workflow definition with validated steps",
)
def create_workflow(
    payload: CreateWorkflowRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowResponse:
    """Create an owned workflow definition with controlled step types and DAG validation."""
    return AiWorkflowService(db).create_workflow(payload, current_user)


@router.get(
    "",
    response_model=WorkflowListResponse,
    summary="List paginated AI workflow definitions for the current user",
)
def list_workflows(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    is_enabled: bool | None = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowListResponse:
    """Return user-scoped AI workflows ordered by recent update."""
    return AiWorkflowService(db).list_workflows(
        current_user=current_user,
        page=page,
        page_size=page_size,
        is_enabled=is_enabled,
    )


# ---------------------------------------------------------------------------
# Execution & Progress Routes (defined before /{workflow_id} to avoid shadowing)
# ---------------------------------------------------------------------------


@router.get(
    "/executions",
    response_model=WorkflowExecutionListResponse,
    summary="List paginated AI workflow execution history for the current user",
)
def list_workflow_executions(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    workflow_id: uuid.UUID | None = Query(default=None),
    research_session_id: uuid.UUID | None = Query(default=None),
    status_filter: WorkflowExecutionStatus | None = Query(default=None, alias="status"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowExecutionListResponse:
    """List past and running workflow executions owned by the current user."""
    return AiWorkflowService(db).list_executions(
        current_user=current_user,
        page=page,
        page_size=page_size,
        workflow_id=workflow_id,
        research_session_id=research_session_id,
        status_filter=status_filter,
    )


@router.get(
    "/executions/{execution_id}",
    response_model=WorkflowExecutionResponse,
    summary="Retrieve full details and step results for a workflow execution",
)
def get_workflow_execution(
    execution_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowExecutionResponse:
    """Fetch an owned workflow execution with live generated-document availability checks."""
    return AiWorkflowService(db).get_execution(execution_id, current_user)


@router.get(
    "/executions/{execution_id}/progress",
    response_model=WorkflowExecutionProgressResponse,
    summary="Retrieve lightweight step-by-step progress for a workflow execution",
)
def get_workflow_execution_progress(
    execution_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowExecutionProgressResponse:
    """Inspect real-time execution status and completed/failed step counts."""
    return AiWorkflowService(db).get_execution_progress(execution_id, current_user)


@router.post(
    "/executions/{execution_id}/cancel",
    response_model=WorkflowExecutionResponse,
    summary="Request cooperative cancellation of a pending or running workflow execution",
)
def cancel_workflow_execution(
    execution_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowExecutionResponse:
    """Signal cooperative cancellation for an owned execution before subsequent steps start."""
    return AiWorkflowService(db).cancel_execution(execution_id, current_user)


# ---------------------------------------------------------------------------
# Individual Workflow CRUD & Execution Routes
# ---------------------------------------------------------------------------


@router.get(
    "/{workflow_id}",
    response_model=WorkflowResponse,
    summary="Retrieve a specific AI workflow definition",
)
def get_workflow(
    workflow_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowResponse:
    """Fetch an owned workflow definition and its ordered steps."""
    return AiWorkflowService(db).get_workflow(workflow_id, current_user)


@router.patch(
    "/{workflow_id}",
    response_model=WorkflowResponse,
    summary="Update workflow metadata, enabled status, or steps",
)
def update_workflow(
    workflow_id: uuid.UUID,
    payload: UpdateWorkflowRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowResponse:
    """Partially update an owned workflow while preserving existing execution history."""
    return AiWorkflowService(db).update_workflow(workflow_id, payload, current_user)


@router.post(
    "/{workflow_id}/enable",
    response_model=WorkflowResponse,
    summary="Enable an owned AI workflow definition",
)
def enable_workflow(
    workflow_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowResponse:
    """Mark an owned workflow as enabled for execution."""
    return AiWorkflowService(db).set_enabled(workflow_id, True, current_user)


@router.post(
    "/{workflow_id}/disable",
    response_model=WorkflowResponse,
    summary="Disable an owned AI workflow definition",
)
def disable_workflow(
    workflow_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowResponse:
    """Disable an owned workflow without deleting its definition or execution history."""
    return AiWorkflowService(db).set_enabled(workflow_id, False, current_user)


@router.delete(
    "/{workflow_id}",
    response_model=MessageResponse,
    summary="Delete an owned AI workflow definition while preserving history and outputs",
)
def delete_workflow(
    workflow_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Delete an owned workflow definition without deleting PDFs, sessions, or execution records."""
    AiWorkflowService(db).delete_workflow(workflow_id, current_user)
    return MessageResponse(message="Workflow deleted successfully.")


@router.post(
    "/{workflow_id}/execute",
    response_model=WorkflowExecutionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Execute an enabled AI workflow sequentially over an owned research session",
)
async def execute_workflow(
    workflow_id: uuid.UUID,
    payload: ExecuteWorkflowRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkflowExecutionResponse:
    """Execute an owned, enabled workflow under strict BYOK, concurrency, and budget limits."""
    return await AiWorkflowService(db).execute_workflow(
        workflow_id=workflow_id,
        payload=payload,
        current_user=current_user,
    )
