"""Pydantic schemas for Phase 14 Task 5 AI Workflow definitions, executions, and progress."""

from datetime import datetime
import json
import re
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.config import settings
from app.schemas.ai_report_generation import (
    DetailLevel,
    FontSizeOption,
    PageSizeOption,
    ReportTemplateId,
    ResearchReportType,
)
from app.schemas.ocr import _validate_ocr_language

WorkflowStepType = Literal[
    "document_indexing",
    "document_analysis",
    "research_qa",
    "deep_reasoning",
    "document_comparison",
    "report_generation",
]

WorkflowExecutionStatus = Literal[
    "pending",
    "running",
    "completed",
    "partially_completed",
    "failed",
    "cancelled",
]

WorkflowStepStatus = Literal[
    "pending",
    "running",
    "completed",
    "failed",
    "skipped",
    "cancelled",
]

STEP_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

FORBIDDEN_CREDENTIAL_KEYS: frozenset[str] = frozenset(
    {
        "api_key",
        "apikey",
        "openai_api_key",
        "secret",
        "secret_key",
        "token",
        "access_token",
        "refresh_token",
        "password",
        "passphrase",
        "credentials",
        "authorization",
        "private_key",
    }
)


def _assert_no_forbidden_keys(obj: Any) -> None:
    """Reject any credential-like keys embedded inside workflow/step configurations."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            norm_k = str(k).strip().lower()
            if norm_k in FORBIDDEN_CREDENTIAL_KEYS or "api_key" in norm_k:
                raise ValueError(
                    f"Credential key '{k}' is forbidden in workflow configurations; server BYOK applies automatically."
                )
            _assert_no_forbidden_keys(v)
    elif isinstance(obj, list):
        for item in obj:
            _assert_no_forbidden_keys(item)


def _check_config_size(payload: dict[str, Any], label: str) -> None:
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(encoded) > settings.AI_WORKFLOW_MAX_CONFIG_BYTES:
        raise ValueError(
            f"{label} exceeds maximum configuration payload size of {settings.AI_WORKFLOW_MAX_CONFIG_BYTES} bytes."
        )


# ---------------------------------------------------------------------------
# Controlled Per-Step Configuration Schemas
# ---------------------------------------------------------------------------


class DocumentIndexingStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    force_reindex: bool = False
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=10)

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


class DocumentAnalysisStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus: str = Field(
        default="Analyze key themes, facts, risks, and core takeaways across the selected documents.",
        min_length=3,
        max_length=2000,
    )
    top_k: int = Field(default=10, ge=1, le=16)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=10)
    use_upstream_context: bool = True

    @field_validator("focus")
    @classmethod
    def clean_focus(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("Analysis focus must contain at least 3 characters.")
        if len(cleaned) > settings.AI_CHAT_MAX_QUESTION_CHARS:
            raise ValueError(
                f"Analysis focus exceeds maximum {settings.AI_CHAT_MAX_QUESTION_CHARS} characters."
            )
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


class ResearchQaStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=1, max_length=4000)
    top_k: int = Field(default=10, ge=1, le=16)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=10)
    use_upstream_context: bool = True

    @field_validator("question")
    @classmethod
    def validate_q(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Question cannot be empty.")
        if len(cleaned) > settings.AI_CHAT_MAX_QUESTION_CHARS:
            raise ValueError(
                f"Question exceeds maximum length of {settings.AI_CHAT_MAX_QUESTION_CHARS} characters."
            )
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


class DeepReasoningStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=1, max_length=4000)
    top_k: int = Field(default=10, ge=1, le=16)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=10)
    use_upstream_context: bool = True

    @field_validator("question")
    @classmethod
    def validate_q(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Question cannot be empty.")
        if len(cleaned) > settings.AI_CHAT_MAX_QUESTION_CHARS:
            raise ValueError(
                f"Question exceeds maximum length of {settings.AI_CHAT_MAX_QUESTION_CHARS} characters."
            )
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


class DocumentComparisonStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    comparison_focus: str = Field(
        default="Compare similarities, key differences, agreements, and conflicting statements across the documents.",
        min_length=3,
        max_length=2000,
    )
    top_k: int = Field(default=12, ge=2, le=16)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    document_ids: list[uuid.UUID] | None = Field(default=None, min_length=2, max_length=10)
    use_upstream_context: bool = True

    @field_validator("comparison_focus")
    @classmethod
    def clean_comp(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("Comparison focus must contain at least 3 characters.")
        if len(cleaned) > settings.AI_CHAT_MAX_QUESTION_CHARS:
            raise ValueError(
                f"Comparison focus exceeds maximum {settings.AI_CHAT_MAX_QUESTION_CHARS} characters."
            )
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


class ReportGenerationStepConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report_type: ResearchReportType = "comprehensive_research"
    template_id: ReportTemplateId | None = None
    instructions: str = Field(..., min_length=3, max_length=4000)
    title: str | None = Field(default=None, max_length=200)
    detail_level: DetailLevel = "standard"
    audience: str | None = Field(default=None, max_length=120)
    reasoning_mode: Literal["standard", "deep"] = "deep"
    include_title_page: bool = True
    include_table_of_contents: bool = False
    include_references: bool = True
    page_size: PageSizeOption = "a4"
    font_family: str = Field(default="liberation_sans", min_length=2, max_length=64)
    allow_font_fallback: bool = True
    font_size: FontSizeOption = "standard"
    output_filename: str | None = Field(default=None, max_length=180)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=10)
    use_upstream_context: bool = True

    @field_validator("instructions")
    @classmethod
    def check_inst(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("Report instructions must contain at least 3 characters.")
        if len(cleaned) > settings.AI_REPORT_MAX_INSTRUCTIONS_CHARS:
            raise ValueError(
                f"Report instructions exceed maximum {settings.AI_REPORT_MAX_INSTRUCTIONS_CHARS} characters."
            )
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


STEP_CONFIG_VALIDATORS: dict[WorkflowStepType, type[BaseModel]] = {
    "document_indexing": DocumentIndexingStepConfig,
    "document_analysis": DocumentAnalysisStepConfig,
    "research_qa": ResearchQaStepConfig,
    "deep_reasoning": DeepReasoningStepConfig,
    "document_comparison": DocumentComparisonStepConfig,
    "report_generation": ReportGenerationStepConfig,
}


class WorkflowGlobalConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stop_on_failure: bool = True
    max_retries: int = Field(default=0, ge=0, le=3)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)

    @field_validator("max_retries")
    @classmethod
    def bound_retries(cls, v: int) -> int:
        if v > settings.AI_WORKFLOW_MAX_RETRIES:
            raise ValueError(
                f"max_retries cannot exceed server limit AI_WORKFLOW_MAX_RETRIES={settings.AI_WORKFLOW_MAX_RETRIES}."
            )
        return v

    @field_validator("ocr_language")
    @classmethod
    def check_ocr(cls, v: str) -> str:
        return _validate_ocr_language(v)


# ---------------------------------------------------------------------------
# Workflow Definition CRUD Schemas
# ---------------------------------------------------------------------------


class WorkflowStepInput(BaseModel):
    """Single ordered step definition submitted when creating or updating a workflow."""

    model_config = ConfigDict(extra="forbid")

    step_key: str = Field(..., min_length=1, max_length=64)
    step_order: int = Field(..., ge=1, le=20)
    step_type: WorkflowStepType
    name: str = Field(..., min_length=1, max_length=160)
    configuration: dict[str, Any] = Field(default_factory=dict)
    depends_on: list[str] = Field(default_factory=list, max_length=10)

    @field_validator("step_key")
    @classmethod
    def check_key(cls, v: str) -> str:
        cleaned = v.strip()
        if not STEP_KEY_RE.match(cleaned):
            raise ValueError(
                "step_key must contain 1-64 alphanumeric, underscore, or hyphen characters."
            )
        return cleaned

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Step name cannot be empty.")
        return cleaned

    @model_validator(mode="after")
    def validate_step_configuration(self) -> "WorkflowStepInput":
        _assert_no_forbidden_keys(self.configuration)
        _check_config_size(self.configuration, f"Step '{self.step_key}' configuration")
        validator_cls = STEP_CONFIG_VALIDATORS[self.step_type]
        validated = validator_cls.model_validate(self.configuration)
        self.configuration = validated.model_dump(mode="json")
        return self


def _validate_workflow_steps(steps: list[WorkflowStepInput]) -> list[WorkflowStepInput]:
    if not steps:
        raise ValueError("Workflow must contain at least 1 step.")
    if len(steps) > settings.AI_WORKFLOW_MAX_STEPS:
        raise ValueError(
            f"Workflow exceeds maximum allowed step count ({settings.AI_WORKFLOW_MAX_STEPS})."
        )

    ordered = sorted(steps, key=lambda s: s.step_order)
    seen_keys: set[str] = set()
    seen_orders: set[int] = set()
    earlier_keys: set[str] = set()

    for step in ordered:
        if step.step_key in seen_keys:
            raise ValueError(f"Duplicate step_key '{step.step_key}' in workflow definition.")
        if step.step_order in seen_orders:
            raise ValueError(f"Duplicate step_order '{step.step_order}' in workflow definition.")
        seen_keys.add(step.step_key)
        seen_orders.add(step.step_order)

        for dep in step.depends_on:
            if dep == step.step_key:
                raise ValueError(f"Step '{step.step_key}' cannot depend on itself.")
            if dep not in earlier_keys:
                raise ValueError(
                    f"Step '{step.step_key}' has invalid or forward dependency '{dep}'. Dependencies must reference earlier steps."
                )
        earlier_keys.add(step.step_key)

    return ordered


class CreateWorkflowRequest(BaseModel):
    """Payload to create a user-owned AI workflow definition."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=600)
    configuration: dict[str, Any] = Field(default_factory=dict)
    is_enabled: bool = True
    steps: list[WorkflowStepInput] = Field(..., min_length=1, max_length=12)

    @field_validator("name")
    @classmethod
    def clean_wf_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Workflow name cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_desc(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_all(self) -> "CreateWorkflowRequest":
        _assert_no_forbidden_keys(self.configuration)
        _check_config_size(self.configuration, "Workflow configuration")
        self.configuration = WorkflowGlobalConfig.model_validate(self.configuration).model_dump(mode="json")
        self.steps = _validate_workflow_steps(self.steps)
        return self


class UpdateWorkflowRequest(BaseModel):
    """Partial update payload for workflow metadata, enabled status, or step sequence."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=600)
    configuration: dict[str, Any] | None = None
    is_enabled: bool | None = None
    steps: list[WorkflowStepInput] | None = Field(default=None, min_length=1, max_length=12)

    @field_validator("name")
    @classmethod
    def clean_wf_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Workflow name cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_desc(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_all(self) -> "UpdateWorkflowRequest":
        if (
            self.name is None
            and self.description is None
            and self.configuration is None
            and self.is_enabled is None
            and self.steps is None
        ):
            raise ValueError("Provide at least one workflow field to update.")
        if self.configuration is not None:
            _assert_no_forbidden_keys(self.configuration)
            _check_config_size(self.configuration, "Workflow configuration")
            self.configuration = WorkflowGlobalConfig.model_validate(self.configuration).model_dump(mode="json")
        if self.steps is not None:
            self.steps = _validate_workflow_steps(self.steps)
        return self


class WorkflowStepResponse(BaseModel):
    id: uuid.UUID
    step_key: str
    step_order: int
    step_type: WorkflowStepType
    name: str
    configuration: dict[str, Any]
    depends_on: list[str]
    created_at: datetime
    updated_at: datetime


class WorkflowResponse(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    configuration: dict[str, Any]
    is_enabled: bool
    step_count: int
    steps: list[WorkflowStepResponse]
    created_at: datetime
    updated_at: datetime


class WorkflowListResponse(BaseModel):
    items: list[WorkflowResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


# ---------------------------------------------------------------------------
# Workflow Execution & Progress Schemas
# ---------------------------------------------------------------------------


class ExecuteWorkflowRequest(BaseModel):
    """Request payload to execute an enabled workflow against an owned research session."""

    model_config = ConfigDict(extra="forbid")

    research_session_id: uuid.UUID
    document_ids: list[uuid.UUID] | None = Field(default=None, min_length=1, max_length=10)
    stop_on_failure: bool | None = None
    max_retries: int | None = Field(default=None, ge=0, le=3)

    @model_validator(mode="after")
    def check_retries(self) -> "ExecuteWorkflowRequest":
        if self.max_retries is not None and self.max_retries > settings.AI_WORKFLOW_MAX_RETRIES:
            raise ValueError(
                f"max_retries cannot exceed server limit AI_WORKFLOW_MAX_RETRIES={settings.AI_WORKFLOW_MAX_RETRIES}."
            )
        return self


class WorkflowExecutionStepResponse(BaseModel):
    id: uuid.UUID
    step_key: str
    step_order: int
    step_type: WorkflowStepType
    status: WorkflowStepStatus
    retry_count: int
    output_document_id: uuid.UUID | None = None
    generated_document_available: bool = False
    download_url: str | None = None
    result_summary: dict[str, Any] | None = None
    error_message: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None


class WorkflowExecutionResponse(BaseModel):
    id: uuid.UUID
    workflow_id: uuid.UUID | None
    workflow_name: str
    research_session_id: uuid.UUID | None
    session_available: bool = True
    status: WorkflowExecutionStatus
    current_step_order: int | None
    total_steps: int
    completed_steps: int
    failed_steps: int
    output_document_ids: list[uuid.UUID]
    summary_text: str | None
    error_message: str | None
    step_results: list[WorkflowExecutionStepResponse]
    availability_warnings: list[str] = Field(default_factory=list)
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime


class WorkflowExecutionProgressResponse(BaseModel):
    execution_id: uuid.UUID
    workflow_id: uuid.UUID | None
    workflow_name: str
    research_session_id: uuid.UUID | None
    status: WorkflowExecutionStatus
    current_step_order: int | None
    total_steps: int
    completed_steps: int
    failed_steps: int
    started_at: datetime | None
    completed_at: datetime | None
    steps: list[WorkflowExecutionStepResponse]


class WorkflowExecutionListResponse(BaseModel):
    items: list[WorkflowExecutionResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
