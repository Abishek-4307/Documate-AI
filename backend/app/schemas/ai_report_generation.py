"""Pydantic schemas for Phase 14 Task 4 AI Document Synthesis & PDF Generation."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.config import settings
from app.schemas.ai_research import ReasoningMode
from app.schemas.document import DocumentResponse
from app.schemas.ocr import _validate_ocr_language

ResearchReportType = Literal[
    "executive_summary",
    "comprehensive_research",
    "comparative_analysis",
    "technical_report",
    "business_analysis",
    "academic_report",
    "custom",
]

ReportTemplateId = Literal[
    "executive",
    "comprehensive_research",
    "comparison",
    "technical",
    "academic",
]

DetailLevel = Literal["concise", "standard", "comprehensive"]
PageSizeOption = Literal["a4", "letter"]
FontSizeOption = Literal["compact", "standard", "large"]

REPORT_TYPE_TO_DEFAULT_TEMPLATE: dict[ResearchReportType, ReportTemplateId] = {
    "executive_summary": "executive",
    "comprehensive_research": "comprehensive_research",
    "comparative_analysis": "comparison",
    "technical_report": "technical",
    "business_analysis": "executive",
    "academic_report": "academic",
    "custom": "comprehensive_research",
}


class GenerateResearchReportRequest(BaseModel):
    """Validated user request to synthesize and persist a new research report PDF."""

    model_config = ConfigDict(extra="forbid")

    report_type: ResearchReportType = "comprehensive_research"
    template_id: ReportTemplateId | None = None
    instructions: str = Field(..., min_length=3, max_length=6000)
    title: str | None = Field(default=None, max_length=200)
    detail_level: DetailLevel = "standard"
    audience: str | None = Field(default=None, max_length=120)
    reasoning_mode: ReasoningMode = "deep"
    include_title_page: bool = True
    include_table_of_contents: bool = False
    include_references: bool = True
    page_size: PageSizeOption = "a4"
    font_family: str = Field(default="liberation_sans", min_length=2, max_length=64)
    allow_font_fallback: bool = True
    font_size: FontSizeOption = "standard"
    output_filename: str | None = Field(default=None, max_length=180)
    ocr_language: str = Field(default="eng", min_length=2, max_length=64)

    @field_validator("instructions")
    @classmethod
    def validate_instructions(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Report instructions must contain at least 3 characters.")
        if len(cleaned) > settings.AI_REPORT_MAX_INSTRUCTIONS_CHARS:
            raise ValueError(
                f"Instructions exceed maximum length of {settings.AI_REPORT_MAX_INSTRUCTIONS_CHARS} characters."
            )
        return cleaned

    @field_validator("title", "audience", "output_filename")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("ocr_language")
    @classmethod
    def validate_ocr_lang(cls, value: str) -> str:
        return _validate_ocr_language(value)


class PlannedReportSection(BaseModel):
    """Planned section structure inside an AI-generated report blueprint."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(default="sec_1", max_length=32)
    title: str = Field(..., min_length=2, max_length=160)
    purpose: str = Field(default="Analyze supporting evidence.", max_length=280)
    query: str = Field(default="", max_length=400)
    include_table: bool = False
    include_list: bool = False


class ReportGenerationPlan(BaseModel):
    """Validated report outline plan adapting sections to instructions and report type."""

    model_config = ConfigDict(extra="ignore")

    report_purpose: str = Field(default="Multi-document research synthesis.", max_length=400)
    intended_audience: str = Field(default="Personal research and decision review.", max_length=180)
    report_title: str = Field(default="Multi-Document Research Report", max_length=200)
    subtitle: str | None = Field(default=None, max_length=240)
    requires_comparison_table: bool = False
    sections: list[PlannedReportSection] = Field(default_factory=list)


class ReportTableData(BaseModel):
    """Structured table inside a generated PDF report with bounded rows and columns."""

    model_config = ConfigDict(extra="ignore")

    caption: str | None = Field(default=None, max_length=200)
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


class ReportSubsectionContent(BaseModel):
    """Structured subsection within a generated report."""

    model_config = ConfigDict(extra="ignore")

    heading: str = Field(..., min_length=1, max_length=160)
    paragraphs: list[str] = Field(default_factory=list)
    bullets: list[str] = Field(default_factory=list)
    numbered_items: list[str] = Field(default_factory=list)
    cited_ref_ids: list[int] = Field(default_factory=list)


class GeneratedReportSection(BaseModel):
    """Structured report section containing prose, lists, tables, and grounded ref_ids."""

    model_config = ConfigDict(extra="ignore")

    title: str = Field(..., min_length=1, max_length=160)
    summary: str | None = Field(default=None, max_length=600)
    paragraphs: list[str] = Field(default_factory=list)
    bullets: list[str] = Field(default_factory=list)
    numbered_items: list[str] = Field(default_factory=list)
    tables: list[ReportTableData] = Field(default_factory=list)
    subsections: list[ReportSubsectionContent] = Field(default_factory=list)
    is_ai_interpretation: bool = False
    cited_ref_ids: list[int] = Field(default_factory=list)


class GeneratedReportContent(BaseModel):
    """Complete synthesized report payload prior to PDF typesetting and validation."""

    model_config = ConfigDict(extra="ignore")

    title: str = Field(default="Multi-Document Research Report", max_length=200)
    subtitle: str | None = Field(default=None, max_length=240)
    executive_summary: str = Field(default="", max_length=4000)
    introduction: str = Field(default="", max_length=3000)
    sections: list[GeneratedReportSection] = Field(default_factory=list)
    key_findings: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    conclusion: str = Field(default="", max_length=3000)
    insufficient_evidence: bool = False
    cited_ref_ids: list[int] = Field(default_factory=list)


class ReportCitationReference(BaseModel):
    """Traceable numbered citation stored with a generated report PDF."""

    citation_number: int = Field(ge=1)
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
    preview_available: bool = True


class GeneratedResearchReportResponse(BaseModel):
    """API response describing a persisted synthesized report PDF and its citations."""

    report_id: uuid.UUID
    session_id: uuid.UUID
    report_title: str
    report_type: ResearchReportType
    template_id: ReportTemplateId
    executive_summary: str
    document: DocumentResponse | None = None
    generated_document_available: bool = True
    download_url: str | None = None
    page_count: int = 0
    sections_count: int = 0
    citations: list[ReportCitationReference] = Field(default_factory=list)
    source_documents_count: int = 0
    insufficient_evidence: bool = False
    fonts_used: list[str] = Field(default_factory=list)
    text_direction: Literal["ltr", "rtl", "mixed"] = "ltr"
    warnings: list[str] = Field(default_factory=list)
    generation_metadata: dict = Field(default_factory=dict)
    created_at: datetime


class ResearchReportListResponse(BaseModel):
    """Paginated list of generated PDF reports recorded on a research session."""

    session_id: uuid.UUID
    items: list[GeneratedResearchReportResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
    availability_warnings: list[str] = Field(default_factory=list)
