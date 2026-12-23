"""Pydantic schemas for Phase 12 AI Document Intelligence features."""

from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, model_validator

SummaryLength = Literal["short", "medium", "detailed"]
CertaintyLevel = Literal["explicit", "inferred"]
EntityCategory = Literal[
    "person",
    "organization",
    "company",
    "government_department",
    "institution",
    "contact_person",
    "other",
]
NerEntityType = Literal[
    "PERSON",
    "ORGANIZATION",
    "LOCATION",
    "DATE_TIME",
    "FINANCIAL",
    "CONTACT",
    "IDENTIFIER",
    "OTHER",
]
NerExtractionSource = Literal["digital_text", "ocr", "mixed"]
ClassificationCategory = Literal[
    "FINANCIAL",
    "LEGAL",
    "PERSONAL",
    "EDUCATIONAL",
    "EMPLOYMENT",
    "BUSINESS",
    "MEDICAL",
    "GOVERNMENT",
    "TECHNICAL",
    "OTHER",
]
ConfidenceBand = Literal["high", "medium", "low"]
ImportanceLevel = Literal["high", "medium", "low"]
InsightBasis = Literal["evidence", "interpretation"]
ActionPriority = Literal["HIGH", "MEDIUM", "LOW", "UNSPECIFIED"]
ActionStatus = Literal["PENDING", "COMPLETED", "IN_PROGRESS", "NOT_SPECIFIED"]
DeadlineType = Literal["EXPLICIT_DATE", "RELATIVE_DATE", "RECURRING", "NO_DEADLINE"]
ActionObligationType = Literal["MANDATORY", "RECOMMENDED", "CONDITIONAL"]
TemporalRelation = Literal["UPCOMING", "PAST", "UNDETERMINED"]
FollowUpCategory = Literal[
    "DOCUMENT_SUBMISSION",
    "PAYMENT",
    "APPROVAL",
    "CONTACT",
    "MEETING",
    "CONDITION",
    "OTHER",
]
ComparisonCategory = Literal[
    "CONTENT",
    "FINANCIAL",
    "DATE_DEADLINE",
    "ENTITY",
    "STRUCTURAL",
    "OTHER",
]
ChangeType = Literal["ADDED", "REMOVED", "MODIFIED", "UNCHANGED", "CONFLICTING"]
ComparisonImportance = Literal["HIGH", "MEDIUM", "LOW"]
ComparisonBasis = Literal["EVIDENCE", "INTERPRETATION"]
ReportType = Literal[
    "EXECUTIVE_SUMMARY",
    "DETAILED_DOCUMENT_ANALYSIS",
    "FINANCIAL_REPORT",
    "LEGAL_DOCUMENT_REPORT",
    "ACTION_ITEMS_REPORT",
    "DOCUMENT_REVIEW_REPORT",
    "CUSTOM_REPORT",
]
ReportSectionId = Literal[
    "document_overview",
    "executive_summary",
    "key_information",
    "important_insights",
    "action_items",
    "financial_information",
    "conclusion",
]
ReportExportFormat = Literal["json", "txt", "csv", "pdf"]


class SummarizePdfRequest(BaseModel):
    """Request body for generating an AI summary of a user-owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    summary_length: SummaryLength = "medium"


class SummaryPageReference(BaseModel):
    """Verified page reference linked to extracted PDF content."""

    page_number: int = Field(ge=1)
    source_type: Literal["digital_text", "ocr"]
    note: str = ""


class SummarizePdfResponse(BaseModel):
    """Structured document-grounded AI PDF summary response."""

    document_id: uuid.UUID
    document_filename: str
    summary_length: SummaryLength
    summary: str
    overview: str
    executive_summary: str
    main_topics: list[str] = Field(default_factory=list)
    important_points: list[str] = Field(default_factory=list)
    key_findings: list[str] = Field(default_factory=list)
    important_dates_and_figures: list[str] = Field(default_factory=list)
    conclusions: list[str] = Field(default_factory=list)
    page_references: list[SummaryPageReference] = Field(default_factory=list)
    insufficient_information: bool = False
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    map_reduce_used: bool = False
    model_used: str


class ExtractInformationRequest(BaseModel):
    """Request body for AI Key Information Extraction from an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class DocumentDetailsInfo(BaseModel):
    """Core metadata explicitly stated in or reliably identified from the document."""

    title: str | None = None
    document_type: str | None = None
    document_number: str | None = None
    reference_number: str | None = None
    document_date: str | None = None
    language: str | None = None
    issuing_organization: str | None = None


class ExtractedEntityItem(BaseModel):
    """Person, company, organization, department, or institution referenced in the PDF."""

    name: str
    category: EntityCategory = "organization"
    role: str | None = None
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class ExtractedDateItem(BaseModel):
    """Significant date extracted with label, certainty, and verified page numbers."""

    label: str
    value: str
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class FinancialLineItem(BaseModel):
    """Additional financial entry when explicitly present in the PDF."""

    label: str
    value: str
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class FinancialInformationInfo(BaseModel):
    """Financial values, invoice identifiers, currency, and due figures."""

    total_amount: str | None = None
    subtotal: str | None = None
    tax_amount: str | None = None
    discounts: str | None = None
    currency: str | None = None
    payment_due: str | None = None
    invoice_number: str | None = None
    transaction_reference: str | None = None
    additional_items: list[FinancialLineItem] = Field(default_factory=list)
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class ContactInformationInfo(BaseModel):
    """Email addresses, phone numbers, postal addresses, and websites."""

    emails: list[str] = Field(default_factory=list)
    phone_numbers: list[str] = Field(default_factory=list)
    postal_addresses: list[str] = Field(default_factory=list)
    websites: list[str] = Field(default_factory=list)
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class OtherDetailItem(BaseModel):
    """Document-specific identifiers, registration/case/account numbers, or key clauses."""

    category: str = "Document Identifier"
    label: str
    value: str
    certainty: CertaintyLevel = "explicit"
    page_numbers: list[int] = Field(default_factory=list)


class ExtractedInformationBundle(BaseModel):
    """Grouped key information categories grounded strictly in the PDF."""

    document_details: DocumentDetailsInfo = Field(default_factory=DocumentDetailsInfo)
    people_and_organizations: list[ExtractedEntityItem] = Field(default_factory=list)
    important_dates: list[ExtractedDateItem] = Field(default_factory=list)
    financial_information: FinancialInformationInfo = Field(
        default_factory=FinancialInformationInfo
    )
    contact_information: ContactInformationInfo = Field(
        default_factory=ContactInformationInfo
    )
    other_important_details: list[OtherDetailItem] = Field(default_factory=list)
    inferred_fields: list[str] = Field(default_factory=list)


class ExtractInformationResponse(BaseModel):
    """Structured JSON response for AI Key Information Extraction."""

    document_id: uuid.UUID
    document_filename: str
    document_type: str | None = None
    extracted_information: ExtractedInformationBundle
    page_references: list[SummaryPageReference] = Field(default_factory=list)
    insufficient_information: bool = False
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    map_reduce_used: bool = False
    model_used: str


class RecognizeEntitiesRequest(BaseModel):
    """Request body for Named Entity Recognition (NER) on an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class RecognizedEntityItem(BaseModel):
    """Single categorized named entity grounded with page provenance."""

    entity_text: str
    entity_type: NerEntityType
    normalized_value: str | None = None
    context: str | None = None
    page_numbers: list[int] = Field(default_factory=list)
    certainty: CertaintyLevel = "explicit"
    extraction_source: NerExtractionSource = "digital_text"


class RecognizeEntitiesResponse(BaseModel):
    """Structured JSON response for PDF Named Entity Recognition."""

    document_id: uuid.UUID
    document_filename: str
    entities: list[RecognizedEntityItem] = Field(default_factory=list)
    entity_counts: dict[NerEntityType, int]
    total_entities: int = Field(ge=0)
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    map_reduce_used: bool = False
    insufficient_information: bool = False
    model_used: str


class ExtractTablesRequest(BaseModel):
    """Request body for Hybrid PDF Table and Structured Data Extraction."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class TableRowItem(BaseModel):
    """Ordered row of stringified cell values preserving numeric and empty cells."""

    row_index: int = Field(ge=0)
    cells: list[str] = Field(default_factory=list)


class ExtractedTableItem(BaseModel):
    """Structured table extracted deterministically or via OCR + BYOK AI structuring."""

    table_id: str
    title: str | None = None
    page_numbers: list[int] = Field(default_factory=list)
    headers: list[str] = Field(default_factory=list)
    rows: list[TableRowItem] = Field(default_factory=list)
    row_count: int = Field(ge=0)
    column_count: int = Field(ge=0)
    extraction_source: NerExtractionSource = "digital_text"
    extraction_method: Literal["native_pdf", "ocr", "ai_assisted"] = "native_pdf"
    merged_across_pages: bool = False
    confidence: Literal["high", "medium", "low"] = "high"


class ExtractTablesResponse(BaseModel):
    """Structured JSON response for PDF Table and Structured Data Extraction."""

    document_id: uuid.UUID
    document_filename: str
    tables: list[ExtractedTableItem] = Field(default_factory=list)
    total_tables: int = Field(ge=0)
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    ai_assisted: bool = False
    truncated: bool = False
    warnings: list[str] = Field(default_factory=list)
    insufficient_information: bool = False
    model_used: str | None = None


class ClassifyDocumentRequest(BaseModel):
    """Request body for AI Document Classification on an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class AlternativeClassificationItem(BaseModel):
    """Secondary or contributing category for multi-topic or ambiguous documents."""

    category: ClassificationCategory
    document_type: str
    subcategory: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    reason: str = ""


class ClassifyDocumentResponse(BaseModel):
    """Structured JSON response for content-grounded AI Document Classification."""

    document_id: uuid.UUID
    document_filename: str
    primary_category: ClassificationCategory
    document_type: str
    subcategory: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    confidence_band: ConfidenceBand = "medium"
    is_mixed_document: bool = False
    alternative_categories: list[AlternativeClassificationItem] = Field(
        default_factory=list
    )
    classification_reason: str
    key_indicators: list[str] = Field(default_factory=list)
    page_references: list[SummaryPageReference] = Field(default_factory=list)
    insufficient_information: bool = False
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    representative_sampling_used: bool = False
    model_used: str


class ExtractInsightsRequest(BaseModel):
    """Request body for AI Important Points & Insights extraction on an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class InsightItem(BaseModel):
    """Grounded takeaway, observation, risk, strength, weakness, or opportunity."""

    title: str
    description: str
    importance: ImportanceLevel = "medium"
    basis: InsightBasis = "evidence"
    page_references: list[int] = Field(default_factory=list)


class ImportantFigureItem(BaseModel):
    """High-significance figure, date, amount, or percentage contextualized from the PDF."""

    label: str
    value: str
    context: str
    importance: ImportanceLevel = "medium"
    page_references: list[int] = Field(default_factory=list)


class ExtractInsightsResponse(BaseModel):
    """Structured JSON response for AI Important Points & Insights."""

    document_id: uuid.UUID
    document_filename: str
    overall_insight: str
    key_takeaways: list[InsightItem] = Field(default_factory=list)
    critical_observations: list[InsightItem] = Field(default_factory=list)
    risks_and_concerns: list[InsightItem] = Field(default_factory=list)
    strengths: list[InsightItem] = Field(default_factory=list)
    weaknesses: list[InsightItem] = Field(default_factory=list)
    opportunities: list[InsightItem] = Field(default_factory=list)
    important_figures: list[ImportantFigureItem] = Field(default_factory=list)
    insufficient_information: bool = False
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    representative_sampling_used: bool = False
    model_used: str


class ExtractActionItemsRequest(BaseModel):
    """Request body for AI Action Items & Deadline Extraction on an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class ActionItemEntry(BaseModel):
    """Structured task or obligation extracted cleanly with deadlines and provenance."""

    id: str
    title: str
    description: str
    assigned_to: str | None = None
    priority: ActionPriority = "UNSPECIFIED"
    status: ActionStatus = "NOT_SPECIFIED"
    obligation_type: ActionObligationType = "MANDATORY"
    deadline: str | None = None
    deadline_text: str | None = None
    deadline_timezone: str | None = None
    deadline_type: DeadlineType = "NO_DEADLINE"
    source_page_references: list[int] = Field(default_factory=list)
    supporting_text: str | None = None
    certainty: Literal["EXPLICIT", "INFERRED"] = "EXPLICIT"


class UpcomingDeadlineItem(BaseModel):
    """Extracted explicit, relative, or recurring deadline summary."""

    title: str
    deadline: str | None = None
    deadline_text: str
    deadline_type: DeadlineType = "EXPLICIT_DATE"
    deadline_timezone: str | None = None
    assigned_to: str | None = None
    priority: ActionPriority = "UNSPECIFIED"
    temporal_relation: TemporalRelation = "UNDETERMINED"
    source_page_references: list[int] = Field(default_factory=list)


class RecurringActionItem(BaseModel):
    """Repeating obligation or scheduled recurring task."""

    title: str
    description: str
    cadence: str
    assigned_to: str | None = None
    priority: ActionPriority = "UNSPECIFIED"
    source_page_references: list[int] = Field(default_factory=list)
    supporting_text: str | None = None


class FollowUpRequirementItem(BaseModel):
    """Follow-up submission, payment, approval, meeting, contact, or condition."""

    category: FollowUpCategory = "OTHER"
    description: str
    counterparty: str | None = None
    deadline_text: str | None = None
    source_page_references: list[int] = Field(default_factory=list)


class ExtractActionItemsResponse(BaseModel):
    """Structured JSON response for AI Action Items & Deadline Extraction."""

    document_id: uuid.UUID
    document_filename: str
    reference_date: str | None = None
    action_items: list[ActionItemEntry] = Field(default_factory=list)
    upcoming_deadlines: list[UpcomingDeadlineItem] = Field(default_factory=list)
    recurring_actions: list[RecurringActionItem] = Field(default_factory=list)
    follow_up_requirements: list[FollowUpRequirementItem] = Field(default_factory=list)
    important_notes: list[str] = Field(default_factory=list)
    insufficient_information: bool = False
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)
    chunks_processed: int = Field(ge=1)
    representative_sampling_used: bool = False
    model_used: str


class CompareDocumentsRequest(BaseModel):
    """Request body for comparing two owned PDF documents."""

    model_config = ConfigDict(extra="forbid")

    document_a_id: uuid.UUID
    document_b_id: uuid.UUID

    @model_validator(mode="after")
    def validate_distinct_documents(self) -> "CompareDocumentsRequest":
        if self.document_a_id == self.document_b_id:
            raise ValueError("Please select two different PDF documents to compare.")
        return self


class ComparedDocumentSummary(BaseModel):
    """Metadata summary for one compared PDF document."""

    document_id: uuid.UUID
    filename: str
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)


class DocumentDifferenceItem(BaseModel):
    """Single categorized content, financial, date, entity, or structural difference."""

    id: str
    category: ComparisonCategory = "CONTENT"
    change_type: ChangeType = "MODIFIED"
    title: str
    description: str
    document_a_value: str | None = None
    document_b_value: str | None = None
    importance: ComparisonImportance = "MEDIUM"
    basis: ComparisonBasis = "EVIDENCE"
    document_a_page_references: list[int] = Field(default_factory=list)
    document_b_page_references: list[int] = Field(default_factory=list)


class DocumentSectionChangeItem(BaseModel):
    """Added or removed section observed between Document A and Document B."""

    title: str
    description: str
    page_references: list[int] = Field(default_factory=list)


class CompareDocumentsResponse(BaseModel):
    """Structured JSON response for semantic and deterministic PDF comparison."""

    document_a: ComparedDocumentSummary
    document_b: ComparedDocumentSummary
    comparison_summary: str
    documents_related: bool = True
    similarities: list[str] = Field(default_factory=list)
    differences: list[DocumentDifferenceItem] = Field(default_factory=list)
    added_sections: list[DocumentSectionChangeItem] = Field(default_factory=list)
    removed_sections: list[DocumentSectionChangeItem] = Field(default_factory=list)
    important_changes: list[str] = Field(default_factory=list)
    deterministic_diff_highlights: list[str] = Field(default_factory=list)
    insufficient_information: bool = False
    document_a_pages_processed: int = Field(ge=1)
    document_b_pages_processed: int = Field(ge=1)
    representative_sampling_used: bool = False
    model_used: str


class GenerateReportRequest(BaseModel):
    """Request body for generating a customizable structured AI report for an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    report_type: ReportType = "EXECUTIVE_SUMMARY"
    custom_instructions: str | None = Field(default=None, max_length=800)
    include_document_overview: bool | None = None
    include_summary: bool | None = None
    include_key_information: bool | None = None
    include_insights: bool | None = None
    include_action_items: bool | None = None
    include_financial_information: bool | None = None
    include_conclusion: bool | None = None


class ReportDocumentMeta(BaseModel):
    """Metadata summary for the analyzed source PDF."""

    document_id: uuid.UUID
    filename: str
    total_pages: int = Field(ge=1)
    digital_pages_count: int = Field(ge=0)
    ocr_pages_count: int = Field(ge=0)


class ReportSectionItem(BaseModel):
    """Structured bullet, obligation, figure, or key detail inside a report section."""

    label: str
    detail: str
    value: str | None = None
    importance: ComparisonImportance = "MEDIUM"
    status: str | None = None
    page_references: list[int] = Field(default_factory=list)


class ReportSection(BaseModel):
    """Single formatted section of an AI structured report."""

    section_id: ReportSectionId
    title: str
    content: str
    items: list[ReportSectionItem] = Field(default_factory=list)
    page_references: list[int] = Field(default_factory=list)
    basis: ComparisonBasis = "EVIDENCE"


class GenerateReportResponse(BaseModel):
    """Structured JSON response for customizable AI reports and multi-format exports."""

    document: ReportDocumentMeta
    report_type: ReportType
    report_title: str
    generated_at: str
    sections_included: list[ReportSectionId] = Field(default_factory=list)
    sections: list[ReportSection] = Field(default_factory=list)
    key_findings: list[str] = Field(default_factory=list)
    important_warnings: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    insufficient_information: bool = False
    representative_sampling_used: bool = False
    model_used: str


class ExportReportRequest(BaseModel):
    """Request body for rendering a generated report into JSON, TXT, CSV, or PDF."""

    model_config = ConfigDict(extra="forbid")

    report: GenerateReportResponse
    export_format: ReportExportFormat = "pdf"
