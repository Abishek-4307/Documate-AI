"""Pydantic schemas for PDF upload, listing, details, and multi-upload results."""

from datetime import datetime
import uuid

from pydantic import BaseModel, ConfigDict


class DocumentResponse(BaseModel):
    """Public document metadata excluding internal filesystem storage paths."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    original_filename: str
    file_size: int
    mime_type: str
    page_count: int
    created_at: datetime
    updated_at: datetime


class DocumentListResponse(BaseModel):
    """Paginated list of documents owned by the authenticated user."""

    items: list[DocumentResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class MultiUploadItemResult(BaseModel):
    """Per-file outcome for multi-file PDF uploads."""

    filename: str
    success: bool
    document: DocumentResponse | None = None
    error: str | None = None


class MultiUploadResponse(BaseModel):
    """Aggregated response for multi-file PDF upload endpoint."""

    results: list[MultiUploadItemResult]
    uploaded_count: int
    failed_count: int
