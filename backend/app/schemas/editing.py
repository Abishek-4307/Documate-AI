"""Pydantic schemas for Phase 8 PDF editing metadata, preview, and editing operations."""

import math
import re
from typing import Annotated, Literal
import uuid

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from app.schemas.document import DocumentResponse

HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
CONTROL_CHARS_EXCEPT_WS_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
MAX_EDIT_OPERATIONS = 500
MAX_FREEHAND_POINTS = 2000
MAX_TOTAL_FREEHAND_POINTS = 50000

WatermarkType = Literal["text", "image"]
WatermarkPosition = Literal["center", "diagonal", "top", "bottom"]
WatermarkPageMode = Literal["all", "specific", "range"]


def _validate_finite_unit(value: float) -> float:
    if not math.isfinite(value) or value < 0.0 or value > 1.0:
        raise ValueError("Normalized coordinate must be a finite number between 0.0 and 1.0.")
    return value


def _validate_positive_unit(value: float) -> float:
    if not math.isfinite(value) or value <= 0.0 or value > 1.0:
        raise ValueError("Normalized dimension must be greater than 0.0 and at most 1.0.")
    return value


def _validate_hex_color(value: str) -> str:
    if not HEX_COLOR_RE.match(value):
        raise ValueError("Color must be a 6-digit hex string like #2563eb.")
    return value.lower()


def _validate_non_empty_text(value: str) -> str:
    if CONTROL_CHARS_EXCEPT_WS_RE.search(value):
        raise ValueError("Text content contains unsupported control characters.")
    if not value or not value.strip():
        raise ValueError("Text content cannot be empty or whitespace only.")
    return value


UnitCoord = Annotated[float, AfterValidator(_validate_finite_unit)]
PositiveUnitSize = Annotated[float, AfterValidator(_validate_positive_unit)]
HexColor = Annotated[str, AfterValidator(_validate_hex_color)]
NonEmptyText = Annotated[str, AfterValidator(_validate_non_empty_text)]


class PdfPageMetadata(BaseModel):
    """Visual dimensions and rotation of a single 1-based PDF page."""

    page_number: int = Field(..., ge=1)
    width_pt: float = Field(..., gt=0)
    height_pt: float = Field(..., gt=0)
    rotation: int = Field(...)


class DocumentEditingMetadataResponse(BaseModel):
    """Document-level and per-page geometry metadata needed by the PDF editor."""

    document_id: uuid.UUID
    original_filename: str
    page_count: int = Field(..., ge=1)
    pages: list[PdfPageMetadata]


class NormalizedPoint(BaseModel):
    """A single normalized 2D point in [0.0, 1.0] page space."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: UnitCoord
    y: UnitCoord


class _BoxBoundsMixin(BaseModel):
    """Shared validation ensuring a normalized box remains inside [0.0, 1.0]."""

    x: UnitCoord
    y: UnitCoord
    width: PositiveUnitSize
    height: PositiveUnitSize

    @model_validator(mode="after")
    def check_box_bounds(self) -> "_BoxBoundsMixin":
        if self.x + self.width > 1.0 + 1e-6 or self.y + self.height > 1.0 + 1e-6:
            raise ValueError("Normalized box (x + width, y + height) cannot exceed 1.0.")
        return self


class TextOperation(BaseModel):
    """Insert single or multi-line text anchored at a normalized point."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["text"]
    page_number: int = Field(..., ge=1)
    x: UnitCoord
    y: UnitCoord
    text: NonEmptyText = Field(..., max_length=2000)
    font_size: float = Field(default=14.0, ge=6.0, le=144.0)
    color: HexColor = "#111827"
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)


class TextBoxOperation(_BoxBoundsMixin):
    """Insert wrapped text inside a normalized rectangle with optional fill/border."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["textbox"]
    page_number: int = Field(..., ge=1)
    text: NonEmptyText = Field(..., max_length=4000)
    font_size: float = Field(default=12.0, ge=6.0, le=144.0)
    color: HexColor = "#111827"
    fill_color: HexColor | None = None
    border_color: HexColor | None = None
    border_width: float = Field(default=1.0, ge=0.0, le=20.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    align: Literal["left", "center", "right"] = "left"


class HighlightOperation(_BoxBoundsMixin):
    """Draw a semi-transparent highlight rectangle over page content."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["highlight"]
    page_number: int = Field(..., ge=1)
    color: HexColor = "#fde047"
    opacity: float = Field(default=0.35, ge=0.05, le=1.0)


class RectOperation(_BoxBoundsMixin):
    """Draw a rectangle outline (and optional fill)."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["rect"]
    page_number: int = Field(..., ge=1)
    color: HexColor = "#2563eb"
    fill_color: HexColor | None = None
    stroke_width: float = Field(default=2.0, ge=0.5, le=30.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)


class CircleOperation(_BoxBoundsMixin):
    """Draw a circle or ellipse inscribed in a normalized bounding box."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["circle"]
    page_number: int = Field(..., ge=1)
    color: HexColor = "#2563eb"
    fill_color: HexColor | None = None
    stroke_width: float = Field(default=2.0, ge=0.5, le=30.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)


class LineOperation(BaseModel):
    """Draw a straight line between two normalized endpoints."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["line"]
    page_number: int = Field(..., ge=1)
    x1: UnitCoord
    y1: UnitCoord
    x2: UnitCoord
    y2: UnitCoord
    color: HexColor = "#2563eb"
    stroke_width: float = Field(default=2.0, ge=0.5, le=30.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)

    @model_validator(mode="after")
    def check_nonzero_length(self) -> "LineOperation":
        if abs(self.x2 - self.x1) <= 1e-7 and abs(self.y2 - self.y1) <= 1e-7:
            raise ValueError("Line endpoints must be distinct.")
        return self


class FreehandOperation(BaseModel):
    """Draw a smooth freehand polyline using normalized point coordinates."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["freehand"]
    page_number: int = Field(..., ge=1)
    points: list[NormalizedPoint] = Field(
        ..., min_length=2, max_length=MAX_FREEHAND_POINTS
    )
    color: HexColor = "#2563eb"
    stroke_width: float = Field(default=2.0, ge=0.5, le=30.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)


EditingOperation = Annotated[
    TextOperation
    | TextBoxOperation
    | HighlightOperation
    | RectOperation
    | CircleOperation
    | LineOperation
    | FreehandOperation,
    Field(discriminator="type"),
]


class ApplyEditsRequest(BaseModel):
    """Request payload for applying ordered editing operations to an owned PDF."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    document_id: uuid.UUID
    output_filename: str | None = Field(default=None, max_length=255)
    operations: list[EditingOperation] = Field(
        ..., min_length=1, max_length=MAX_EDIT_OPERATIONS
    )

    @model_validator(mode="after")
    def check_total_freehand_points(self) -> "ApplyEditsRequest":
        total_points = sum(
            len(op.points) for op in self.operations if isinstance(op, FreehandOperation)
        )
        if total_points > MAX_TOTAL_FREEHAND_POINTS:
            raise ValueError(
                f"Total freehand points across all operations cannot exceed {MAX_TOTAL_FREEHAND_POINTS}."
            )
        return self


class ApplyEditsResponse(BaseModel):
    """Response returned after saving an edited PDF as a new Document."""

    document_id: uuid.UUID
    original_filename: str
    edited_filename: str
    original_file_size: int
    edited_file_size: int
    page_count: int
    operations_applied: int
    message: str
    document: DocumentResponse


class WatermarkRequest(BaseModel):
    """Validated configuration for stamping text or image watermarks onto PDF pages."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    document_id: uuid.UUID
    watermark_type: WatermarkType
    text: str | None = Field(default=None, max_length=200)
    font_size: float = Field(default=48.0, ge=8.0, le=144.0)
    color: HexColor = "#64748b"
    opacity: float = Field(default=0.3, ge=0.05, le=1.0)
    rotation: float = Field(default=0.0, ge=-180.0, le=180.0)
    position: WatermarkPosition = "center"
    scale: float = Field(default=0.35, ge=0.05, le=1.0)
    page_mode: WatermarkPageMode = "all"
    page_ranges: str | None = Field(default=None, max_length=255)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_watermark_fields(self) -> "WatermarkRequest":
        if self.watermark_type == "text":
            if not self.text or not self.text.strip():
                raise ValueError("Watermark text is required for text watermarks.")
            _validate_non_empty_text(self.text)
        if self.page_mode in {"specific", "range"} and (
            not self.page_ranges or not self.page_ranges.strip()
        ):
            raise ValueError(
                "Page numbers or page ranges are required when not applying to all pages."
            )
        return self


class WatermarkPdfResponse(BaseModel):
    """Response returned after applying a text or image watermark to a PDF."""

    document_id: uuid.UUID
    original_filename: str
    watermarked_filename: str
    watermark_type: WatermarkType
    pages_watermarked: int
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse
