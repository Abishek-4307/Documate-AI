"""Pydantic schemas for Phase 15 Dashboard overview, AI history, timeline, and folders."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.document import DocumentResponse

AiActivityType = Literal[
    "ai_chat",
    "research_session",
    "research_report",
    "translation",
    "document_analysis",
    "workflow_execution",
]

AiActivityFilterType = Literal[
    "all",
    "ai_chat",
    "research_session",
    "research_report",
    "translation",
    "document_analysis",
    "workflow_execution",
]

TimelineCategory = Literal[
    "document",
    "editing",
    "conversion",
    "security",
    "ocr",
    "ai_chat",
    "research",
    "translation",
    "workflow",
    "folder",
]

TimelineFilterCategory = Literal[
    "all",
    "document",
    "editing",
    "conversion",
    "security",
    "ocr",
    "ai_chat",
    "research",
    "translation",
    "workflow",
    "folder",
]

SortOrderOption = Literal["desc", "asc"]


def _validate_folder_name(raw: str) -> str:
    cleaned = " ".join(str(raw or "").strip().split())
    if not cleaned:
        raise ValueError("Folder name cannot be empty.")
    if len(cleaned) > 120:
        raise ValueError("Folder name cannot exceed 120 characters.")
    if "/" in cleaned or "\\" in cleaned or ".." in cleaned or "\x00" in cleaned:
        raise ValueError("Folder name contains invalid path characters.")
    return cleaned


class CreateFolderRequest(BaseModel):
    """Payload to create a personal document folder."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        return _validate_folder_name(v)


class UpdateFolderRequest(BaseModel):
    """Payload to rename an owned folder."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        return _validate_folder_name(v)


class MoveDocumentsToFolderRequest(BaseModel):
    """Payload to move one or more owned documents into a folder or back to root."""

    model_config = ConfigDict(extra="forbid")

    document_ids: list[uuid.UUID] = Field(..., min_length=1, max_length=100)

    @field_validator("document_ids")
    @classmethod
    def dedupe_ids(cls, values: list[uuid.UUID]) -> list[uuid.UUID]:
        seen: set[uuid.UUID] = set()
        result: list[uuid.UUID] = []
        for item in values:
            if item not in seen:
                seen.add(item)
                result.append(item)
        return result


class FolderResponse(BaseModel):
    id: uuid.UUID
    name: str
    document_count: int = 0
    created_at: datetime
    updated_at: datetime


class FolderListResponse(BaseModel):
    items: list[FolderResponse]
    total: int


class WorkflowExecutionSummaryMetrics(BaseModel):
    total_workflows: int = 0
    enabled_workflows: int = 0
    total_executions: int = 0
    completed_executions: int = 0
    failed_executions: int = 0
    running_executions: int = 0


class RecentResearchSessionItem(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    document_count: int = 0
    message_count: int = 0
    last_activity_at: datetime


class AiActivityItem(BaseModel):
    id: str
    activity_type: AiActivityType
    title: str
    description: str
    status: str | None = None
    target_route: str
    created_at: datetime


class AiHistoryListResponse(BaseModel):
    items: list[AiActivityItem]
    total: int
    page: int
    page_size: int
    total_pages: int


class TimelineEventItem(BaseModel):
    id: str
    event_type: str
    category: TimelineCategory
    title: str
    description: str
    status: str | None = None
    target_route: str | None = None
    document_id: uuid.UUID | None = None
    timestamp: datetime


class TimelineListResponse(BaseModel):
    items: list[TimelineEventItem]
    total: int
    page: int
    page_size: int
    total_pages: int


class DashboardOverviewResponse(BaseModel):
    total_uploaded_documents: int = 0
    total_generated_documents: int = 0
    total_documents: int = 0
    favorite_documents_count: int = 0
    folders_count: int = 0
    total_documents_processed: int = 0
    research_sessions_count: int = 0
    ai_chat_sessions_count: int = 0
    translation_history_count: int = 0
    generated_reports_count: int = 0
    workflow_summary: WorkflowExecutionSummaryMetrics
    recent_documents: list[DocumentResponse] = Field(default_factory=list)
    recent_ai_activities: list[AiActivityItem] = Field(default_factory=list)
    recent_research_sessions: list[RecentResearchSessionItem] = Field(default_factory=list)
    recent_timeline: list[TimelineEventItem] = Field(default_factory=list)
