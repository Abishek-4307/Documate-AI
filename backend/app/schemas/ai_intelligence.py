"""Pydantic schemas for Phase 12 AI Document Intelligence features."""

from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field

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
