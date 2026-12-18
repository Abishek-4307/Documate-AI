"""Pydantic schemas for Phase 7 PDF conversion endpoints."""

from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.document import DocumentResponse

PdfToOtherType = Literal[
    "pdf_to_word",
    "pdf_to_excel",
    "pdf_to_powerpoint",
    "pdf_to_jpg",
    "pdf_to_png",
]

OtherToPdfType = Literal[
    "word_to_pdf",
    "excel_to_pdf",
    "powerpoint_to_pdf",
    "jpg_to_pdf",
    "png_to_pdf",
]

ConversionType = Literal[
    "pdf_to_word",
    "pdf_to_excel",
    "pdf_to_powerpoint",
    "pdf_to_jpg",
    "pdf_to_png",
    "word_to_pdf",
    "excel_to_pdf",
    "powerpoint_to_pdf",
    "jpg_to_pdf",
    "png_to_pdf",
]


class ConversionSettings(BaseModel):
    """Optional conversion configuration for image rendering and output naming."""

    model_config = ConfigDict(extra="forbid")

    dpi: Literal[72, 150, 300] = 150
    image_quality: int = Field(default=85, ge=10, le=95)
    output_filename: str | None = Field(default=None, max_length=255)


class ConvertDocumentRequest(BaseModel):
    """Request payload for converting an already-stored user document."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    conversion_type: ConversionType
    settings: ConversionSettings = Field(default_factory=ConversionSettings)


class ConvertDocumentResponse(BaseModel):
    """Structured metadata response returned after a successful conversion."""

    document_id: uuid.UUID
    original_filename: str
    converted_filename: str
    source_format: str
    output_format: str
    mime_type: str
    original_file_size: int
    converted_file_size: int
    page_count: int
    conversion_status: str
    message: str
    document: DocumentResponse


class ConversionCapabilitiesResponse(BaseModel):
    """Server capability flags for external conversion dependencies."""

    libreoffice_available: bool
    office_to_pdf_supported: bool
