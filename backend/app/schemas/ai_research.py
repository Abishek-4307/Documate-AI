"""Pydantic schemas for Phase 14 Task 2 Multi-Document Research sessions, QA, and citations."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.config import settings
from app.schemas.ocr import _validate_ocr_language

MIN_RESEARCH_SESSION_DOCS_CREATE = 2
MAX_RESEARCH_DOCUMENTS = 10
DEFAULT_RESEARCH_TOP_K = 10
MAX_RESEARCH_TOP_K = 16
MAX_RESEARCH_CONTEXT_CHARS = 16000
MAX_RESEARCH_HISTORY_TURNS = 6
MAX_RESEARCH_EXCERPT_CHARS = 240
MAX_INDEX_PER_TURN = 3

ResearchSessionStatus = Literal["active", "archived"]
SortOrderType = Literal["asc", "desc"]
ReasoningMode = Literal["standard", "deep"]
ReasoningStepCategory = Literal[
    "fact_extraction",
    "document_summarization",
    "comparison",
    "relationship_analysis",
    "contradiction_detection",
    "evidence_verification",
    "final_synthesis",
]
EvidenceCoverageStatus = Literal["sufficient", "partial", "insufficient"]


def _dedupe_uuid_list(values: list[uuid.UUID]) -> list[uuid.UUID]:
    seen: set[uuid.UUID] = set()
    ordered: list[uuid.UUID] = []
    for item in values:
        if item not in seen:
            seen.add(item)
            ordered.append(item)
    return ordered


class ResearchSessionCreateRequest(BaseModel):
    """Payload to create a user-owned multi-document research session."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, max_length=200)
    document_ids: list[uuid.UUID] = Field(
        ...,
        min_length=MIN_RESEARCH_SESSION_DOCS_CREATE,
        max_length=MAX_RESEARCH_DOCUMENTS,
    )

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("document_ids")
    @classmethod
    def validate_unique_document_ids(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        unique = _dedupe_uuid_list(value)
        if len(unique) < MIN_RESEARCH_SESSION_DOCS_CREATE:
            raise ValueError(
                f"Select at least {MIN_RESEARCH_SESSION_DOCS_CREATE} distinct PDF documents "
                "to create a multi-document research session."
            )
        if len(unique) > MAX_RESEARCH_DOCUMENTS:
            raise ValueError(
                f"A research session supports at most {MAX_RESEARCH_DOCUMENTS} documents."
            )
        return unique


class ResearchSessionUpdateRequest(BaseModel):
    """Payload to rename or archive/reactivate an existing research session."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, max_length=200)
    status: ResearchSessionStatus | None = None

    @field_validator("title")
    @classmethod
    def validate_non_empty_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Research session title cannot be empty.")
        return cleaned

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> "ResearchSessionUpdateRequest":
        if self.title is None and self.status is None:
            raise ValueError("Provide at least one field to update (title or status).")
        return self


class AttachResearchDocumentsRequest(BaseModel):
    """Payload to attach one or more additional owned PDFs to a research session."""

    model_config = ConfigDict(extra="forbid")

    document_ids: list[uuid.UUID] = Field(
        ...,
        min_length=1,
        max_length=MAX_RESEARCH_DOCUMENTS,
    )

    @field_validator("document_ids")
    @classmethod
    def dedupe_ids(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        unique = _dedupe_uuid_list(value)
        if not unique:
            raise ValueError("Provide at least one document ID to attach.")
        return unique


class AskResearchQuestionRequest(BaseModel):
    """Question submission payload for multi-document semantic retrieval and synthesis."""

    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=1, max_length=8000)
    top_k: int = Field(default=DEFAULT_RESEARCH_TOP_K, ge=1, le=MAX_RESEARCH_TOP_K)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    reasoning_mode: ReasoningMode = Field(default="standard")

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

    @field_validator("ocr_language")
    @classmethod
    def validate_ocr_lang(cls, value: str) -> str:
        return _validate_ocr_language(value)


class ResearchSessionDocumentItem(BaseModel):
    """Owned PDF document currently attached to a research session with index status."""

    document_id: uuid.UUID
    original_filename: str
    page_count: int
    file_size: int
    index_status: Literal["not_indexed", "processing", "ready", "failed"]
    chunk_count: int = 0
    needs_reindex: bool = False
    added_at: datetime


class ResearchSessionSummary(BaseModel):
    """Summary view of a multi-document research session."""

    id: uuid.UUID
    title: str
    status: ResearchSessionStatus
    document_count: int = 0
    ready_document_count: int = 0
    message_count: int = 0
    created_at: datetime
    updated_at: datetime
    last_activity_at: datetime


class ResearchSessionDetailResponse(BaseModel):
    """Detailed view of a research session alongside attached documents and warnings."""

    session: ResearchSessionSummary
    documents: list[ResearchSessionDocumentItem]
    warnings: list[str] = Field(default_factory=list)


class ResearchSessionListResponse(BaseModel):
    """Paginated list of user-owned multi-document research sessions."""

    items: list[ResearchSessionSummary]
    total: int
    page: int
    page_size: int
    total_pages: int


class ResearchCitationResponse(BaseModel):
    """Verified cross-document citation with lifecycle-safe read-time availability fields."""

    document_id: uuid.UUID
    document_filename: str
    page_number: int = Field(ge=1)
    page_end: int = Field(ge=1)
    chunk_index: int = Field(ge=0)
    content_hash: str
    source_type: Literal["digital_text", "ocr"]
    score: float = Field(ge=0.0, le=1.0)
    excerpt: str | None = None
    document_available: bool = True
    attached_to_session: bool = True
    preview_available: bool = True


class ResearchMessageResponse(BaseModel):
    """Persisted user query or grounded multi-document assistant response."""

    id: uuid.UUID
    session_id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[ResearchCitationResponse] = Field(default_factory=list)
    response_metadata: dict | None = None
    model_used: str | None = None
    insufficient_evidence: bool = False
    created_at: datetime


class ResearchMessageListResponse(BaseModel):
    """Paginated research conversation messages with availability diagnostics."""

    session_id: uuid.UUID
    items: list[ResearchMessageResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
    availability_warnings: list[str] = Field(default_factory=list)


class DecomposedSubQuestion(BaseModel):
    """Single bounded sub-question produced during question decomposition."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(default="q1", max_length=24)
    question: str = Field(..., min_length=3, max_length=400)
    purpose: str = Field(default="Investigate sub-topic across PDFs.", max_length=240)
    category: ReasoningStepCategory = "fact_extraction"
    depends_on: list[str] = Field(default_factory=list)


class QuestionDecompositionPlan(BaseModel):
    """Validated LLM decomposition plan identifying dimensions and sub-questions."""

    model_config = ConfigDict(extra="ignore")

    question_complexity: Literal["simple", "moderate", "complex"] = "moderate"
    requires_comparison: bool = False
    requires_summarization: bool = False
    requires_contradiction_check: bool = False
    requires_trend_analysis: bool = False
    dimensions: list[str] = Field(default_factory=list)
    sub_questions: list[DecomposedSubQuestion] = Field(default_factory=list)


class ResearchStepPlan(BaseModel):
    """Validated execution step inside the multi-step reasoning DAG."""

    model_config = ConfigDict(extra="forbid")

    step_id: str = Field(..., min_length=1, max_length=24)
    category: ReasoningStepCategory
    purpose: str = Field(..., min_length=3, max_length=240)
    query: str = Field(..., min_length=2, max_length=400)
    depends_on: list[str] = Field(default_factory=list)
    can_run_independently: bool = True


class ResearchStepExecutionSummary(BaseModel):
    """Concise non-secret telemetry for an executed reasoning step."""

    step_id: str
    category: ReasoningStepCategory
    purpose: str
    status: Literal["completed", "partial", "skipped"]
    retrieval_attempts: int = 0
    chunks_retrieved: int = 0


class EvaluatedFindingItem(BaseModel):
    """Concise source-attributed evidence assessment item."""

    model_config = ConfigDict(extra="ignore")

    claim: str = Field(..., min_length=1, max_length=500)
    status: Literal["supported", "partially_supported", "conflicting", "unsupported"]
    source_documents: list[str] = Field(default_factory=list)


class EvidenceEvaluationResult(BaseModel):
    """Structured assessment of multi-document evidence sufficiency and gaps."""

    model_config = ConfigDict(extra="ignore")

    coverage_status: EvidenceCoverageStatus = "partial"
    supported_findings: list[EvaluatedFindingItem] = Field(default_factory=list)
    partially_supported_findings: list[EvaluatedFindingItem] = Field(default_factory=list)
    conflicting_findings: list[EvaluatedFindingItem] = Field(default_factory=list)
    unsupported_assumptions: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    follow_up_queries: list[str] = Field(default_factory=list)


class SynthesisSectionItem(BaseModel):
    """Adaptive output section included inside final multi-document answers."""

    title: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=1, max_length=4000)


class AskResearchQuestionResponse(BaseModel):
    """Completed multi-document Q&A turn returning updated session and persisted messages."""

    session: ResearchSessionDetailResponse
    user_message: ResearchMessageResponse
    assistant_message: ResearchMessageResponse
    warnings: list[str] = Field(default_factory=list)
