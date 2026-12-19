"""Pydantic schemas for Phase 10 OCR & Document Scanning endpoints."""

import re
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.document import DocumentResponse

OCR_LANGUAGE_RE = re.compile(r"^[a-zA-Z]{2,3}(?:\+[a-zA-Z]{2,3})*$")


def _validate_ocr_language(value: str) -> str:
    cleaned = value.strip().lower()
    if not cleaned or not OCR_LANGUAGE_RE.fullmatch(cleaned):
        raise ValueError(
            "Invalid OCR language code. Use codes like 'eng', 'hin', 'tam', or combined 'eng+hin'."
        )
    return cleaned


class OcrLanguageOption(BaseModel):
    """Describes an OCR language code and whether it is installed on this server."""

    code: str
    label: str
    installed: bool
    engines: list[str]


class OcrCapabilitiesResponse(BaseModel):
    """Runtime OCR engine availability, installed languages, and resource limits."""

    ocr_available: bool
    primary_engine: str | None = None
    rapidocr_available: bool
    tesseract_available: bool
    supports_combined_languages: bool
    available_languages: list[OcrLanguageOption]
    planned_languages: list[OcrLanguageOption]
    supported_image_formats: list[str]
    max_upload_size_mb: int
    max_pdf_pages: int
    max_image_dimension: int
    max_image_pixels: int
    default_dpi: int
    max_dpi: int
    notes: list[str]


class OcrTextLine(BaseModel):
    """Single recognized text segment with optional confidence score and pixel polygon."""

    text: str
    confidence: float | None = None
    bbox: list[list[float]] | None = None


class OcrPageResult(BaseModel):
    """OCR extraction details for a single 1-based PDF page."""

    page_number: int
    source: Literal["ocr", "digital_text", "empty"]
    ocr_applied: bool
    text: str
    character_count: int
    line_count: int
    average_confidence: float | None = None


class OcrPdfRequest(BaseModel):
    """Request body for extracting text from an owned stored PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    language: str = Field(default="eng", min_length=2, max_length=64)
    force_ocr: bool = False
    dpi: int = Field(default=200, ge=100, le=300)
    preprocess: bool = True
    deskew: bool = False
    enhance_contrast: bool = False
    denoise: bool = False
    page_ranges: str | None = Field(default=None, max_length=200)

    @field_validator("language")
    @classmethod
    def check_language(cls, value: str) -> str:
        return _validate_ocr_language(value)


class OcrPdfResponse(BaseModel):
    """Structured page-by-page OCR result for a stored or uploaded PDF."""

    document_id: uuid.UUID | None = None
    original_filename: str
    language: str
    engine_used: str
    total_pages: int
    pages_processed: int
    ocr_pages_count: int
    digital_pages_count: int
    empty_pages_count: int
    full_text: str
    pages: list[OcrPageResult]
    processing_time_ms: int


class SearchablePdfRequest(BaseModel):
    """Request body for generating a searchable PDF from an owned scanned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    language: str = Field(default="eng", min_length=2, max_length=64)
    force_ocr: bool = False
    dpi: int = Field(default=200, ge=100, le=300)
    preprocess: bool = True
    deskew: bool = False
    enhance_contrast: bool = False
    denoise: bool = False
    output_filename: str | None = Field(default=None, max_length=255)

    @field_validator("language")
    @classmethod
    def check_language(cls, value: str) -> str:
        return _validate_ocr_language(value)


class SearchablePdfResponse(BaseModel):
    """Response returned after creating a new searchable PDF document."""

    document_id: uuid.UUID
    original_filename: str
    searchable_filename: str
    language: str
    engine_used: str
    total_pages: int
    pages_ocr_applied: int
    pages_preserved_digital: int
    extracted_chars_added: int
    page_count: int
    file_size: int
    processing_time_ms: int
    message: str
    document: DocumentResponse


class ImageOcrResponse(BaseModel):
    """Structured OCR text extraction response for an uploaded image."""

    filename: str
    image_format: str
    width: int
    height: int
    language: str
    engine_used: str
    text: str
    line_count: int
    average_confidence: float | None = None
    lines: list[OcrTextLine]
    processing_time_ms: int
