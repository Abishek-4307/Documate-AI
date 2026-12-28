"""Pydantic schemas for PDF upload, advanced listing, editing, and multi-upload results."""

from datetime import datetime
import re
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

DocumentFileTypeFilter = Literal["all", "pdf", "archive", "image"]
DocumentOriginFilter = Literal["all", "uploaded", "generated"]
DocumentSortByOption = Literal["created_at", "file_size", "original_filename"]
DocumentSortOrderOption = Literal["desc", "asc"]

INVALID_FILENAME_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def sanitize_document_display_filename(raw: str) -> str:
    """Validate and normalize a safe document display filename preventing path traversal."""
    cleaned = str(raw or "").strip()
    if not cleaned:
        raise ValueError("Filename cannot be empty.")
    if ".." in cleaned or "/" in cleaned or "\\" in cleaned or "\x00" in cleaned:
        raise ValueError("Filename cannot contain path traversal characters.")
    cleaned = INVALID_FILENAME_CHARS_RE.sub("", cleaned).strip(" .")
    if not cleaned:
        raise ValueError("Filename contains no valid characters.")
    if len(cleaned) > 255:
        raise ValueError("Filename cannot exceed 255 characters.")
    return cleaned


class DocumentResponse(BaseModel):
    """Public document metadata excluding internal filesystem storage paths."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    original_filename: str
    file_size: int
    mime_type: str
    page_count: int
    is_favorite: bool = False
    is_generated: bool = False
    source_tool: str | None = None
    folder_id: uuid.UUID | None = None
    folder_name: str | None = None
    created_at: datetime
    updated_at: datetime


class UpdateDocumentRequest(BaseModel):
    """Payload to rename, toggle favorite status, or assign folder for an owned document."""

    model_config = ConfigDict(extra="forbid")

    original_filename: str | None = Field(default=None, min_length=1, max_length=255)
    is_favorite: bool | None = None
    folder_id: uuid.UUID | None = None
    clear_folder: bool = False

    @field_validator("original_filename")
    @classmethod
    def check_filename(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return sanitize_document_display_filename(v)

    @model_validator(mode="after")
    def require_any_change(self) -> "UpdateDocumentRequest":
        if (
            self.original_filename is None
            and self.is_favorite is None
            and self.folder_id is None
            and not self.clear_folder
        ):
            raise ValueError("Provide at least one document field to update.")
        return self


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
