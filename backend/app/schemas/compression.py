"""Pydantic schemas for Phase 6 PDF compression and optimization endpoints."""

from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.document import DocumentResponse

CompressionLevel = Literal["low", "recommended", "high"]


class CompressPdfRequest(BaseModel):
    """Request payload to compress and optimize an existing user-owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    compression_level: CompressionLevel = "recommended"
    remove_metadata: bool = False
    output_filename: str | None = Field(default=None, max_length=255)


class CompressPdfResponse(BaseModel):
    """Response payload reporting before/after file sizes and saved document metadata."""

    document_id: uuid.UUID
    original_filename: str
    compressed_filename: str
    original_file_size: int
    compressed_file_size: int
    bytes_saved: int
    percentage_reduction: float
    compression_level: CompressionLevel
    remove_metadata: bool
    processing_status: str
    message: str
    document: DocumentResponse
