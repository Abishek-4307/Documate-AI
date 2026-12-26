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
TextAlign = Literal["left", "center", "right", "justify"]
TextDirectionOption = Literal["auto", "ltr", "rtl"]


def _validate_font_family_name(value: str) -> str:
    if CONTROL_CHARS_EXCEPT_WS_RE.search(value):
        raise ValueError("Font family name contains unsupported control characters.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Font family name cannot be empty.")
    return cleaned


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
FontFamilyName = Annotated[str, AfterValidator(_validate_font_family_name)]


class FontFamilyCapability(BaseModel):
    """Metadata describing an installed bundled font family and supported scripts."""

    family_id: str
    display_name: str
    category: str
    version: str
    license_spdx: str
    available: bool
    variants: list[str]
    native_scripts: list[str]


class EditingFontCapabilitiesResponse(BaseModel):
    """Available PDF editing fonts and runtime multilingual script support."""

    default_family: str
    families: list[FontFamilyCapability]
    host_fallback_scripts: list[str]
    rtl_supported: bool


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
    font_family: FontFamilyName = Field(default="liberation_sans", max_length=80)
    font_size: float = Field(default=14.0, ge=6.0, le=144.0)
    color: HexColor = "#111827"
    bold: bool = False
    italic: bool = False
    underline: bool = False
    align: TextAlign = "left"
    line_spacing: float = Field(default=1.25, ge=0.8, le=3.0)
    text_direction: TextDirectionOption = "auto"
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)


class TextBoxOperation(_BoxBoundsMixin):
    """Insert wrapped text inside a normalized rectangle with optional fill/border."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    type: Literal["textbox"]
    page_number: int = Field(..., ge=1)
    text: NonEmptyText = Field(..., max_length=4000)
    font_family: FontFamilyName = Field(default="liberation_sans", max_length=80)
    font_size: float = Field(default=12.0, ge=6.0, le=144.0)
    color: HexColor = "#111827"
    bold: bool = False
    italic: bool = False
    underline: bool = False
    fill_color: HexColor | None = None
    border_color: HexColor | None = None
    border_width: float = Field(default=1.0, ge=0.0, le=20.0)
    line_spacing: float = Field(default=1.25, ge=0.8, le=3.0)
    text_direction: TextDirectionOption = "auto"
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    align: TextAlign = "left"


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


MAX_TEXT_REPLACEMENTS = 100
ExtractedDirection = Literal["ltr", "rtl", "mixed"]


class NormalizedBoxSchema(BaseModel):
    """Normalized [0.0, 1.0] visual bounding box relative to PDF page dimensions."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: UnitCoord
    y: UnitCoord
    width: PositiveUnitSize
    height: PositiveUnitSize

    @model_validator(mode="after")
    def check_bounds(self) -> "NormalizedBoxSchema":
        if self.x + self.width > 1.0 + 1e-6 or self.y + self.height > 1.0 + 1e-6:
            raise ValueError("Normalized box (x + width, y + height) cannot exceed 1.0.")
        return self


class ExtractedCharInfo(BaseModel):
    """Individual character geometry within an extracted PDF text span."""

    index: int = Field(..., ge=0)
    char: str
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    origin: NormalizedPoint
    origin_pt: list[float]


class ExtractedSpanStyle(BaseModel):
    """Detected typography and color attributes of an extracted PDF text span."""

    font_name_raw: str
    font_family_resolved: str
    font_size_pt: float = Field(..., gt=0)
    color: HexColor
    bold: bool
    italic: bool
    flags: int
    ascender: float
    descender: float
    is_fallback_font: bool
    fallback_note: str | None = None


class ExtractedTextSpan(BaseModel):
    """A single PDF text span with deterministic ID, coordinates, angle, and typography."""

    span_id: str
    page_number: int = Field(..., ge=1)
    block_index: int = Field(..., ge=0)
    line_index: int = Field(..., ge=0)
    span_index: int = Field(..., ge=0)
    text: str
    char_count: int = Field(..., ge=0)
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    origin: NormalizedPoint
    origin_pt: list[float]
    direction: ExtractedDirection
    line_dir: list[float]
    text_angle_deg: float
    writing_mode: int
    style: ExtractedSpanStyle
    chars: list[ExtractedCharInfo] | None = None


class ExtractedTextLine(BaseModel):
    """Ordered spans forming a single visual line of PDF text."""

    line_id: str
    page_number: int = Field(..., ge=1)
    text: str
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    line_dir: list[float]
    text_angle_deg: float
    direction: ExtractedDirection
    spans: list[ExtractedTextSpan]


class ExtractedTextBlock(BaseModel):
    """Structured paragraph/region block composed of visual PDF text lines."""

    block_id: str
    page_number: int = Field(..., ge=1)
    text: str
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    lines: list[ExtractedTextLine]


class PageTextExtractionResponse(BaseModel):
    """Structured existing-text inspection payload for a single PDF page."""

    document_id: uuid.UUID
    page_number: int = Field(..., ge=1)
    page_width_pt: float = Field(..., gt=0)
    page_height_pt: float = Field(..., gt=0)
    page_rotation: int
    has_extractable_text: bool
    is_likely_scanned: bool
    total_blocks: int = Field(..., ge=0)
    total_lines: int = Field(..., ge=0)
    total_spans: int = Field(..., ge=0)
    blocks: list[ExtractedTextBlock]


class TextTargetSelector(BaseModel):
    """Geometric and identifier selector resolving a unique existing-text target."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    page_number: int = Field(..., ge=1)
    span_id: str | None = Field(default=None, min_length=1, max_length=128)
    span_ids: list[str] | None = Field(default=None, min_length=1, max_length=200)
    selection_box: NormalizedBoxSchema | None = None
    char_start: int | None = Field(default=None, ge=0)
    char_end: int | None = Field(default=None, ge=1)
    selected_text: str | None = Field(default=None, max_length=8000)
    expected_original_text: str | None = Field(default=None, max_length=8000)

    @model_validator(mode="after")
    def validate_selector(self) -> "TextTargetSelector":
        if not self.span_id and not self.span_ids and self.selection_box is None:
            raise ValueError(
                "At least one selector (span_id, span_ids, or selection_box) must be supplied."
            )
        if self.char_start is not None or self.char_end is not None:
            if self.char_start is None or self.char_end is None or self.char_end <= self.char_start:
                raise ValueError("char_start and char_end must define a non-empty ascending range.")
            if not self.span_id or self.span_ids:
                raise ValueError("Character-index slicing requires a single span_id.")
        if self.selected_text is not None and CONTROL_CHARS_EXCEPT_WS_RE.search(self.selected_text):
            raise ValueError("selected_text contains unsupported control characters.")
        if self.expected_original_text is not None and CONTROL_CHARS_EXCEPT_WS_RE.search(
            self.expected_original_text
        ):
            raise ValueError("expected_original_text contains unsupported control characters.")
        return self


class ResolvedTextTargetResponse(BaseModel):
    """Exact resolved target region, text, and detected formatting metadata."""

    document_id: uuid.UUID
    page_number: int = Field(..., ge=1)
    target_id: str
    matched_span_ids: list[str]
    resolved_text: str
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    origin: NormalizedPoint
    origin_pt: list[float]
    detected_style: ExtractedSpanStyle
    text_angle_deg: float
    direction: ExtractedDirection
    is_multiline: bool
    line_count: int = Field(..., ge=1)
    warnings: list[str] = Field(default_factory=list)


class TextStyleOverrides(BaseModel):
    """Optional formatting overrides applied when reinserting replacement text."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    font_family: FontFamilyName | None = Field(default=None, max_length=80)
    font_size: float | None = Field(default=None, ge=6.0, le=144.0)
    color: HexColor | None = None
    bold: bool | None = None
    italic: bool | None = None
    underline: bool | None = None
    align: TextAlign | None = None
    line_spacing: float | None = Field(default=None, ge=0.8, le=3.0)
    opacity: float | None = Field(default=None, ge=0.05, le=1.0)
    text_direction: TextDirectionOption | None = None


class TextReplacementItem(BaseModel):
    """Single targeted genuine existing-text replacement or deletion request."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    target: TextTargetSelector
    replacement_text: str = Field(default="", max_length=8000)
    delete_text: bool = False
    style_overrides: TextStyleOverrides | None = None
    allow_font_fallback: bool = True
    allow_margin_expansion: bool = True

    @model_validator(mode="after")
    def validate_replacement_or_delete(self) -> "TextReplacementItem":
        if CONTROL_CHARS_EXCEPT_WS_RE.search(self.replacement_text):
            raise ValueError("Text content contains unsupported control characters.")
        if self.delete_text:
            self.replacement_text = ""
            return self
        if not self.replacement_text or not self.replacement_text.strip():
            raise ValueError("Text content cannot be empty or whitespace only.")
        return self


class ReplaceExistingTextRequest(BaseModel):
    """Batch request for genuinely redacting and replacing existing text inside a PDF."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    replacements: list[TextReplacementItem] = Field(
        ..., min_length=1, max_length=MAX_TEXT_REPLACEMENTS
    )
    output_filename: str | None = Field(default=None, max_length=255)


class ReplacedTextItemResult(BaseModel):
    """Per-operation summary and warnings returned after genuine replacement."""

    target_id: str
    page_number: int = Field(..., ge=1)
    original_text: str
    replacement_text: str
    matched_span_ids: list[str]
    preserved_style: ExtractedSpanStyle
    applied_font_family: str
    applied_variant: str
    fallback_used: bool
    warnings: list[str] = Field(default_factory=list)


class ReplaceExistingTextResponse(BaseModel):
    """Result returned after saving a PDF with genuinely redacted and replaced text."""

    document_id: uuid.UUID
    original_filename: str
    edited_filename: str
    original_file_size: int
    edited_file_size: int
    page_count: int
    replacements_applied: int
    warnings: list[str] = Field(default_factory=list)
    replaced_items: list[ReplacedTextItemResult]
    message: str
    document: DocumentResponse


ImageCropMode = Literal["clip", "permanent"]
ImageEditOperationName = Literal[
    "add",
    "move",
    "resize",
    "crop",
    "rotate",
    "replace",
    "delete",
]


class ImagePlacementSummary(BaseModel):
    """Structured metadata and visual geometry for a single PDF image placement."""

    image_id: str
    page_number: int = Field(..., ge=1)
    xref: int = Field(..., ge=0)
    smask_xref: int = Field(default=0, ge=0)
    occurrence_index: int = Field(..., ge=0)
    occurrence_count: int = Field(..., ge=1)
    is_shared_resource: bool
    in_form_xobject: bool
    is_clipped: bool
    has_transparency: bool
    pixel_width: int = Field(..., ge=1)
    pixel_height: int = Field(..., ge=1)
    bpc: int = Field(default=8, ge=1)
    colorspace_name: str | None = None
    format_detected: str
    bbox: NormalizedBoxSchema
    bbox_pt: list[float]
    unclipped_bbox: NormalizedBoxSchema
    unclipped_bbox_pt: list[float]
    transform: list[float]
    rotation_deg: float
    scale_x: float
    scale_y: float
    aspect_ratio: float


class PageImageExtractionResponse(BaseModel):
    """Extracted image placement inventory for a single PDF page."""

    document_id: uuid.UUID
    page_number: int = Field(..., ge=1)
    page_width_pt: float = Field(..., gt=0)
    page_height_pt: float = Field(..., gt=0)
    page_rotation: int
    total_images: int = Field(..., ge=0)
    unique_resource_count: int = Field(..., ge=0)
    images: list[ImagePlacementSummary]


class ImageTargetSelector(BaseModel):
    """Identifier and/or normalized visual selector targeting a PDF image placement."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    page_number: int = Field(..., ge=1)
    image_id: str | None = Field(default=None, min_length=1, max_length=128)
    selection_box: NormalizedBoxSchema | None = None
    point: NormalizedPoint | None = None

    @model_validator(mode="after")
    def validate_selector(self) -> "ImageTargetSelector":
        if not self.image_id and self.selection_box is None and self.point is None:
            raise ValueError(
                "At least one selector (image_id, selection_box, or point) must be supplied."
            )
        return self


class ResolvedImageTargetResponse(BaseModel):
    """Diagnostic match outcome when resolving a PDF image placement target."""

    document_id: uuid.UUID
    page_number: int = Field(..., ge=1)
    match_status: Literal["matched", "ambiguous", "not_found"]
    image: ImagePlacementSummary | None = None
    candidate_image_ids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class MoveImageRequest(BaseModel):
    """Reposition an existing PDF image placement without scaling or cropping."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    selector: ImageTargetSelector
    x: UnitCoord
    y: UnitCoord
    output_filename: str | None = Field(default=None, max_length=255)


class ResizeImageRequest(BaseModel):
    """Resize (and optionally reposition) an existing PDF image placement."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    selector: ImageTargetSelector
    x: UnitCoord | None = None
    y: UnitCoord | None = None
    width: PositiveUnitSize
    height: PositiveUnitSize
    keep_aspect_ratio: bool = True
    output_filename: str | None = Field(default=None, max_length=255)


class CropBoxSchema(BaseModel):
    """Normalized [0.0, 1.0] crop region inside an existing image's bounding box."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    x: UnitCoord
    y: UnitCoord
    width: PositiveUnitSize
    height: PositiveUnitSize

    @model_validator(mode="after")
    def validate_crop_bounds(self) -> "CropBoxSchema":
        if self.x + self.width > 1.0 + 1e-6 or self.y + self.height > 1.0 + 1e-6:
            raise ValueError("Crop box must lie entirely within the normalized [0.0, 1.0] image region.")
        return self


class CropImageRequest(BaseModel):
    """Crop an existing PDF image placement via non-destructive clipping or permanent crop."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    selector: ImageTargetSelector
    crop_box: CropBoxSchema
    crop_mode: ImageCropMode = "clip"
    output_filename: str | None = Field(default=None, max_length=255)


class RotateImageRequest(BaseModel):
    """Rotate an existing PDF image placement by an orthogonal or arbitrary clockwise angle."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    selector: ImageTargetSelector
    angle: float = Field(..., ge=-360.0, le=360.0)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_angle(self) -> "RotateImageRequest":
        if not math.isfinite(self.angle):
            raise ValueError("Rotation angle must be a finite number.")
        if abs(self.angle % 360.0) < 1e-4:
            raise ValueError("Rotation angle must represent a non-zero rotation.")
        return self


class DeleteImageRequest(BaseModel):
    """Delete a single targeted PDF image placement while preserving sibling content."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    selector: ImageTargetSelector
    output_filename: str | None = Field(default=None, max_length=255)


class ImageEditResponse(BaseModel):
    """Result returned after applying an authenticated PDF image mutation."""

    document_id: uuid.UUID
    operation: ImageEditOperationName
    original_filename: str
    edited_filename: str
    original_file_size: int = Field(..., ge=0)
    edited_file_size: int = Field(..., ge=0)
    page_count: int = Field(..., ge=1)
    affected_page: int = Field(..., ge=1)
    target_image_id: str | None = None
    updated_image: ImagePlacementSummary | None = None
    warnings: list[str] = Field(default_factory=list)
    message: str
    document: DocumentResponse


PageOrientation = Literal["portrait", "landscape", "square"]
BlankPageSizeOption = Literal[
    "match_target",
    "A4",
    "A3",
    "A5",
    "Letter",
    "Legal",
    "custom",
]
InsertPositionOption = Literal["beginning", "end", "before", "after"]
DuplicatePositionOption = Literal[
    "after_each",
    "after_selection",
    "before_selection",
    "at_end",
]
SplitModeOption = Literal["every_page", "group_size", "ranges"]
PageManagementOperationName = Literal[
    "insert_blank",
    "insert_pdf",
    "delete",
    "reorder",
    "rotate",
    "duplicate",
    "extract",
    "merge",
]


def _validate_positive_unique_pages(pages: list[int], field_name: str = "pages") -> list[int]:
    if not pages:
        raise ValueError(f"{field_name} cannot be empty.")
    for p in pages:
        if p < 1:
            raise ValueError(f"{field_name} must contain only 1-based positive page numbers.")
    if len(set(pages)) != len(pages):
        raise ValueError(f"{field_name} contains duplicate page numbers.")
    return pages


class PageDetailInfo(BaseModel):
    """Rich metadata and geometry for one page inside a PDF document."""

    page_number: int = Field(..., ge=1)
    width_pt: float = Field(..., gt=0)
    height_pt: float = Field(..., gt=0)
    rotation: int
    orientation: PageOrientation
    standard_size: str
    page_label: str | None = None
    annotation_count: int = Field(..., ge=0)
    image_count: int = Field(..., ge=0)
    has_text: bool


class PageManagementInfoResponse(BaseModel):
    """Document-level inventory of pages and per-page metadata for management UI."""

    document_id: uuid.UUID
    original_filename: str
    file_size: int = Field(..., ge=0)
    page_count: int = Field(..., ge=1)
    has_page_labels: bool
    pages: list[PageDetailInfo]


class InsertBlankPageRequest(BaseModel):
    """Insert one or more configurable blank pages into an existing PDF."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    position: InsertPositionOption = "end"
    target_page: int | None = Field(default=None, ge=1)
    count: int = Field(default=1, ge=1, le=20)
    page_size: BlankPageSizeOption = "match_target"
    orientation: Literal["portrait", "landscape"] = "portrait"
    custom_width_pt: float | None = Field(default=None, gt=72.0, le=5000.0)
    custom_height_pt: float | None = Field(default=None, gt=72.0, le=5000.0)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_blank_page_request(self) -> "InsertBlankPageRequest":
        if self.position in ("before", "after") and self.target_page is None:
            raise ValueError("target_page is required when inserting before or after a page.")
        if self.page_size == "custom":
            if self.custom_width_pt is None or self.custom_height_pt is None:
                raise ValueError("custom_width_pt and custom_height_pt are required for custom page_size.")
            if not math.isfinite(self.custom_width_pt) or not math.isfinite(self.custom_height_pt):
                raise ValueError("Custom page dimensions must be finite numbers.")
        return self


class InsertFromPdfRequest(BaseModel):
    """Insert all or selected pages from another user-owned PDF at a target position."""

    model_config = ConfigDict(extra="forbid")

    source_document_id: uuid.UUID
    pages: list[int] | None = Field(default=None, min_length=1, max_length=500)
    ranges: str | None = Field(default=None, max_length=500)
    position: InsertPositionOption = "end"
    target_page: int | None = Field(default=None, ge=1)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_insert_from_pdf(self) -> "InsertFromPdfRequest":
        if self.position in ("before", "after") and self.target_page is None:
            raise ValueError("target_page is required when inserting before or after a page.")
        if self.pages is not None:
            _validate_positive_unique_pages(self.pages, "pages")
        return self


class DeletePagesRequest(BaseModel):
    """Delete one or more selected pages while preventing an empty output document."""

    model_config = ConfigDict(extra="forbid")

    pages: list[int] | None = Field(default=None, min_length=1, max_length=500)
    ranges: str | None = Field(default=None, max_length=500)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_delete_selection(self) -> "DeletePagesRequest":
        if self.pages is None and (self.ranges is None or not self.ranges.strip()):
            raise ValueError("Provide at least one page or page range to delete.")
        if self.pages is not None:
            _validate_positive_unique_pages(self.pages, "pages")
        return self


class ReorderPagesRequest(BaseModel):
    """Reorder every page in a PDF using a complete permutation of 1..page_count."""

    model_config = ConfigDict(extra="forbid")

    page_order: list[int] = Field(..., min_length=1, max_length=2000)
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_order_elements(self) -> "ReorderPagesRequest":
        _validate_positive_unique_pages(self.page_order, "page_order")
        return self


class RotatePagesRequest(BaseModel):
    """Rotate selected or all pages by 90, 180, or 270 degrees clockwise."""

    model_config = ConfigDict(extra="forbid")

    angle: Literal[90, 180, 270]
    pages: list[int] | None = Field(default=None, min_length=1, max_length=500)
    apply_to_all: bool = False
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_rotate_selection(self) -> "RotatePagesRequest":
        if not self.apply_to_all and not self.pages:
            raise ValueError("Select at least one page to rotate or enable apply_to_all.")
        if self.pages is not None:
            _validate_positive_unique_pages(self.pages, "pages")
        return self


class DuplicatePagesRequest(BaseModel):
    """Duplicate one or more selected pages at a chosen insertion placement."""

    model_config = ConfigDict(extra="forbid")

    pages: list[int] = Field(..., min_length=1, max_length=100)
    count: int = Field(default=1, ge=1, le=10)
    insert_position: DuplicatePositionOption = "after_each"
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_duplicate_pages(self) -> "DuplicatePagesRequest":
        _validate_positive_unique_pages(self.pages, "pages")
        return self


class ExtractPagesRequest(BaseModel):
    """Extract selected pages or ranges into a new standalone PDF document."""

    model_config = ConfigDict(extra="forbid")

    pages: list[int] | None = Field(default=None, min_length=1, max_length=500)
    ranges: str | None = Field(default=None, max_length=500)
    preserve_requested_order: bool = True
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_extract_selection(self) -> "ExtractPagesRequest":
        if self.pages is None and (self.ranges is None or not self.ranges.strip()):
            raise ValueError("Provide at least one page or page range to extract.")
        if self.pages is not None:
            _validate_positive_unique_pages(self.pages, "pages")
        return self


class SplitDocumentRequest(BaseModel):
    """Split a PDF into individual pages, equal-sized groups, or explicit page ranges."""

    model_config = ConfigDict(extra="forbid")

    mode: SplitModeOption
    group_size: int | None = Field(default=None, ge=1, le=500)
    ranges: str | None = Field(default=None, max_length=500)
    output_prefix: str | None = Field(default=None, max_length=180)

    @model_validator(mode="after")
    def validate_split_mode(self) -> "SplitDocumentRequest":
        if self.mode == "group_size" and self.group_size is None:
            raise ValueError("group_size is required when splitting by equal-sized groups.")
        if self.mode == "ranges" and (self.ranges is None or not self.ranges.strip()):
            raise ValueError("ranges is required when splitting by explicit page ranges.")
        return self


class MergeSourceItem(BaseModel):
    """Single source PDF with optional subset of pages/ranges for merging."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    pages: list[int] | None = Field(default=None, min_length=1, max_length=500)
    ranges: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_merge_item(self) -> "MergeSourceItem":
        if self.pages is not None:
            _validate_positive_unique_pages(self.pages, "pages")
        return self


class MergeDocumentsRequest(BaseModel):
    """Merge 2 to 20 user-owned PDFs (or selected page ranges) in exact order."""

    model_config = ConfigDict(extra="forbid")

    sources: list[MergeSourceItem] = Field(..., min_length=2, max_length=20)
    output_filename: str | None = Field(default=None, max_length=255)


class PageManagementEditResponse(BaseModel):
    """Result returned after applying a structural page-management operation."""

    document_id: uuid.UUID
    operation: PageManagementOperationName
    original_filename: str
    edited_filename: str
    original_file_size: int = Field(..., ge=0)
    edited_file_size: int = Field(..., ge=0)
    previous_page_count: int = Field(..., ge=1)
    page_count: int = Field(..., ge=1)
    warnings: list[str] = Field(default_factory=list)
    message: str
    document: DocumentResponse


class PageManagementSplitResponse(BaseModel):
    """Transaction-safe result returning all new PDFs created by splitting a document."""

    source_document_id: uuid.UUID
    mode: SplitModeOption
    created_count: int = Field(..., ge=1)
    documents: list[DocumentResponse]
    warnings: list[str] = Field(default_factory=list)
    message: str
