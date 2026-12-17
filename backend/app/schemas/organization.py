"""Pydantic request and response schemas for Phase 5 PDF organization endpoints."""

from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.document import DocumentResponse

PlacementOption = Literal[
    "top_left",
    "top_center",
    "top_right",
    "bottom_left",
    "bottom_center",
    "bottom_right",
]


class MergePdfRequest(BaseModel):
    """Request payload to merge two or more user-owned PDFs in order."""

    model_config = ConfigDict(extra="forbid")

    document_ids: list[uuid.UUID] = Field(..., min_length=2, max_length=20)
    output_filename: str | None = Field(default=None, max_length=255)


class SplitPdfRequest(BaseModel):
    """Request payload to split a PDF by page ranges or into single-page PDFs."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    mode: Literal["ranges", "every_page"]
    ranges: str | None = Field(default=None, max_length=500)


class SplitPdfResponse(BaseModel):
    """Response payload returning metadata for all PDFs produced by a split."""

    documents: list[DocumentResponse]
    created_count: int


class OrganizePdfRequest(BaseModel):
    """Request payload to reorder all pages of a PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    page_order: list[int] = Field(..., min_length=1)
    output_filename: str | None = Field(default=None, max_length=255)


class RotatePdfRequest(BaseModel):
    """Request payload to rotate selected or all pages by 90, 180, or 270 degrees."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    rotation: Literal[90, 180, 270]
    apply_to_all: bool = False
    pages: list[int] | None = None
    output_filename: str | None = Field(default=None, max_length=255)


class ExtractPdfRequest(BaseModel):
    """Request payload to extract selected pages or ranges into a new PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    pages: list[int] | None = None
    ranges: str | None = Field(default=None, max_length=500)
    output_filename: str | None = Field(default=None, max_length=255)


class RemovePagesRequest(BaseModel):
    """Request payload to remove selected pages or ranges from a PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    pages: list[int] | None = None
    ranges: str | None = Field(default=None, max_length=500)
    output_filename: str | None = Field(default=None, max_length=255)


class PageNumbersRequest(BaseModel):
    """Request payload to stamp configurable page numbers onto a PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    start_number: int = Field(default=1, ge=1, le=100000)
    placement: PlacementOption = "bottom_center"
    font_size: int = Field(default=12, ge=8, le=48)
    output_filename: str | None = Field(default=None, max_length=255)
