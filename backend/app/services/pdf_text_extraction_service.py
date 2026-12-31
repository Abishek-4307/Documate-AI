"""Structured existing-PDF text extraction and formatting metadata service (Step 2)."""

from dataclasses import dataclass
import hashlib
import logging
import math
import re
import uuid

from fastapi import HTTPException, status
import pymupdf
from sqlalchemy.orm import Session

from app.models.user import User
from app.services.font_registry_service import (
    DEFAULT_FONT_FAMILY,
    FontRegistryService,
    detect_text_direction,
    get_font_registry,
)
from app.services.pdf_editing_service import PdfEditingService
from app.services.storage_service import DocumentStorageBackend

logger = logging.getLogger(__name__)

EXTRACTION_FLAGS = (
    pymupdf.TEXT_PRESERVE_WHITESPACE
    | pymupdf.TEXT_MEDIABOX_CLIP
    | pymupdf.TEXT_PRESERVE_SPANS
)

SUBSET_PREFIX_RE = re.compile(r"^[A-Z]{6}\+")

# Exact or metrically equivalent embedded PDF font stems mapped cleanly to bundled families
EXACT_METRIC_FONT_ALIASES: dict[str, tuple[str, bool]] = {
    "helvetica": ("liberation_sans", False),
    "helv": ("liberation_sans", False),
    "arial": ("liberation_sans", False),
    "arialmt": ("liberation_sans", False),
    "liberationsans": ("liberation_sans", False),
    "sans": ("liberation_sans", False),
    "times": ("liberation_serif", False),
    "timesroman": ("liberation_serif", False),
    "timesnewroman": ("liberation_serif", False),
    "timesnewromanpsmt": ("liberation_serif", False),
    "liberationserif": ("liberation_serif", False),
    "courier": ("liberation_mono", False),
    "cour": ("liberation_mono", False),
    "couriernew": ("liberation_mono", False),
    "couriernewpsmt": ("liberation_mono", False),
    "liberationmono": ("liberation_mono", False),
    "notosans": ("noto_sans", False),
}


@dataclass(frozen=True)
class InternalChar:
    index: int
    char: str
    bbox_pt: tuple[float, float, float, float]
    origin_pt: tuple[float, float]
    is_whitespace: bool


@dataclass(frozen=True)
class InternalSpan:
    span_id: str
    page_number: int
    block_index: int
    line_index: int
    span_index: int
    text: str
    bbox_pt: tuple[float, float, float, float]
    origin_pt: tuple[float, float]
    line_dir: tuple[float, float]
    text_angle_deg: float
    writing_mode: int
    direction: str
    font_name_raw: str
    font_family_resolved: str
    font_size_pt: float
    color_hex: str
    bold: bool
    italic: bool
    flags: int
    ascender: float
    descender: float
    is_fallback_font: bool
    fallback_note: str | None
    chars: tuple[InternalChar, ...]


@dataclass(frozen=True)
class InternalLine:
    line_id: str
    page_number: int
    block_index: int
    line_index: int
    text: str
    bbox_pt: tuple[float, float, float, float]
    line_dir: tuple[float, float]
    text_angle_deg: float
    direction: str
    spans: tuple[InternalSpan, ...]


@dataclass(frozen=True)
class InternalBlock:
    block_id: str
    page_number: int
    block_index: int
    text: str
    bbox_pt: tuple[float, float, float, float]
    lines: tuple[InternalLine, ...]


@dataclass(frozen=True)
class InternalPageText:
    page_number: int
    page_width_pt: float
    page_height_pt: float
    page_rect: pymupdf.Rect
    page_rotation: int
    has_extractable_text: bool
    is_likely_scanned: bool
    blocks: tuple[InternalBlock, ...]
    spans_by_id: dict[str, InternalSpan]
    all_spans: tuple[InternalSpan, ...]


def int_rgb_to_hex(color_int: int | None) -> str:
    """Convert PyMuPDF 24-bit integer color to canonical #rrggbb hex string."""
    if color_int is None:
        return "#000000"
    val = int(color_int) & 0xFFFFFF
    return f"#{val:06x}"


def normalize_box_dict(
    bbox_pt: tuple[float, float, float, float],
    page_rect: pymupdf.Rect,
) -> dict[str, float]:
    """Convert PDF point bbox (x0, y0, x1, y1) inside page_rect to clamped [0, 1] box dict."""
    w = max(1.0, float(page_rect.width))
    h = max(1.0, float(page_rect.height))
    x0 = max(0.0, min(1.0, (bbox_pt[0] - page_rect.x0) / w))
    y0 = max(0.0, min(1.0, (bbox_pt[1] - page_rect.y0) / h))
    x1 = max(0.0, min(1.0, (bbox_pt[2] - page_rect.x0) / w))
    y1 = max(0.0, min(1.0, (bbox_pt[3] - page_rect.y0) / h))
    return {
        "x": round(x0, 5),
        "y": round(y0, 5),
        "width": round(max(1e-5, x1 - x0), 5),
        "height": round(max(1e-5, y1 - y0), 5),
    }


def normalize_point_dict(
    point_pt: tuple[float, float],
    page_rect: pymupdf.Rect,
) -> dict[str, float]:
    """Convert PDF point (x, y) inside page_rect to clamped [0, 1] coordinates."""
    w = max(1.0, float(page_rect.width))
    h = max(1.0, float(page_rect.height))
    return {
        "x": round(max(0.0, min(1.0, (point_pt[0] - page_rect.x0) / w)), 5),
        "y": round(max(0.0, min(1.0, (point_pt[1] - page_rect.y0) / h)), 5),
    }


def denormalize_box_rect(
    x: float,
    y: float,
    width: float,
    height: float,
    page_rect: pymupdf.Rect,
) -> pymupdf.Rect:
    """Convert normalized [0, 1] box coords to visual PyMuPDF page_rect points."""
    x0 = page_rect.x0 + x * page_rect.width
    y0 = page_rect.y0 + y * page_rect.height
    x1 = page_rect.x0 + min(1.0, x + width) * page_rect.width
    y1 = page_rect.y0 + min(1.0, y + height) * page_rect.height
    return pymupdf.Rect(x0, y0, max(x0 + 0.1, x1), max(y0 + 0.1, y1))


def resolve_pdf_font_metadata(
    raw_font_name: str,
    flags: int,
    registry: FontRegistryService,
) -> tuple[str, bool, bool, bool, str | None]:
    """Infer (resolved_family_id, bold, italic, is_fallback, fallback_note) from PDF span metadata."""
    cleaned_raw = (raw_font_name or "").strip()
    unprefixed = SUBSET_PREFIX_RE.sub("", cleaned_raw)
    lowered_full = unprefixed.lower()
    stem = re.sub(r"[^a-z0-9]+", "", re.split(r"[-,_]", unprefixed)[0].lower())

    bold = bool(flags & pymupdf.TEXT_FONT_BOLD) or any(
        tok in lowered_full for tok in ("bold", "black", "heavy", "semibold", "demi")
    )
    italic = bool(flags & pymupdf.TEXT_FONT_ITALIC) or any(
        tok in lowered_full for tok in ("italic", "oblique", "slanted")
    )

    # Check exact or well-known Base14/metric-equivalent font stems
    for key, (fam_id, is_fb) in EXACT_METRIC_FONT_ALIASES.items():
        if stem == key or re.sub(r"[^a-z0-9]+", "", lowered_full).startswith(key):
            try:
                resolved_fam, _, _ = registry.resolve_font_family(fam_id, allow_fallback=True)
                note = None
                if fam_id != "noto_sans" and stem not in ("liberationsans", "liberationserif", "liberationmono"):
                    note = (
                        f"Original font '{unprefixed or raw_font_name}' mapped to metrically compatible "
                        f"'{resolved_fam.display_name}'."
                    )
                return resolved_fam.family_id, bold, italic, is_fb, note
            except Exception:
                break

    # Unknown or custom embedded font -> infer sans / serif / mono cleanly via flags + name hints
    is_mono = bool(flags & pymupdf.TEXT_FONT_MONOSPACED) or any(
        tok in lowered_full for tok in ("mono", "consola", "menlo", "courier", "fixed", "code")
    )
    is_serif = bool(flags & pymupdf.TEXT_FONT_SERIFED) or any(
        tok in lowered_full
        for tok in ("serif", "times", "georgia", "garamond", "palatino", "cambria", "baskerville")
    )
    target_family = (
        "liberation_mono"
        if is_mono
        else ("liberation_serif" if is_serif else DEFAULT_FONT_FAMILY)
    )
    resolved_fam, _, _ = registry.resolve_font_family(target_family, allow_fallback=True)
    display_orig = unprefixed or raw_font_name or "Unknown"
    note = (
        f"Original embedded font '{display_orig}' is unavailable for re-insertion; "
        f"falling back to '{resolved_fam.display_name}'."
    )
    return resolved_fam.family_id, bold, italic, True, note


def _compute_text_angle(line_dir: tuple[float, float]) -> float:
    dx, dy = float(line_dir[0]), float(line_dir[1])
    if abs(dx) < 1e-6 and abs(dy) < 1e-6:
        return 0.0
    angle = math.degrees(math.atan2(-dy, dx)) % 360.0
    return round(0.0 if abs(angle - 360.0) < 0.01 else angle, 2)


def extract_page_structure_from_fitz(
    page: pymupdf.Page,
    *,
    page_number: int,
    registry: FontRegistryService,
) -> InternalPageText:
    """Extract deterministic blocks/lines/spans/chars and style metadata from a PyMuPDF Page."""
    page_rect = page.rect
    raw_dict = page.get_text("rawdict", flags=EXTRACTION_FLAGS)
    blocks_out: list[InternalBlock] = []
    spans_by_id: dict[str, InternalSpan] = {}
    all_spans: list[InternalSpan] = []

    for b_idx, block in enumerate(raw_dict.get("blocks", [])):
        if block.get("type", 0) != 0:
            continue

        lines_out: list[InternalLine] = []
        for l_idx, line in enumerate(block.get("lines", [])):
            raw_dir = line.get("dir", (1.0, 0.0))
            line_dir = (float(raw_dir[0]), float(raw_dir[1]))
            angle_deg = _compute_text_angle(line_dir)
            wmode = int(line.get("wmode", 0))

            spans_out: list[InternalSpan] = []
            for s_idx, span in enumerate(line.get("spans", [])):
                raw_chars = span.get("chars") or []
                span_text = "".join(c.get("c", "") for c in raw_chars) if raw_chars else str(span.get("text") or "")
                if span_text == "":
                    continue

                chars_list: list[InternalChar] = []
                for c_idx, ch_item in enumerate(raw_chars):
                    ch_val = str(ch_item.get("c") or "")
                    cb = ch_item.get("bbox") or span.get("bbox")
                    co = ch_item.get("origin") or span.get("origin")
                    chars_list.append(
                        InternalChar(
                            index=c_idx,
                            char=ch_val,
                            bbox_pt=(float(cb[0]), float(cb[1]), float(cb[2]), float(cb[3])),
                            origin_pt=(float(co[0]), float(co[1])),
                            is_whitespace=(ch_val.strip() == ""),
                        )
                    )

                sb = span.get("bbox") or line.get("bbox")
                so = span.get("origin") or (sb[0], sb[3])
                bbox_pt = (float(sb[0]), float(sb[1]), float(sb[2]), float(sb[3]))
                origin_pt = (float(so[0]), float(so[1]))

                flags = int(span.get("flags", 0))
                font_raw = str(span.get("font") or "")
                font_size_pt = max(1.0, float(span.get("size", 12.0)))
                color_hex = int_rgb_to_hex(span.get("color"))
                ascender = float(span.get("ascender", 0.9))
                descender = float(span.get("descender", -0.2))

                resolved_family, is_bold, is_italic, is_fb, fb_note = resolve_pdf_font_metadata(
                    font_raw, flags, registry
                )

                fingerprint_src = (
                    f"{page_number}:{b_idx}:{l_idx}:{s_idx}:"
                    f"{round(bbox_pt[0], 2)}:{round(bbox_pt[1], 2)}:{span_text}"
                )
                short_digest = hashlib.sha1(fingerprint_src.encode("utf-8")).hexdigest()[:8]
                span_id = f"p{page_number}-b{b_idx}-l{l_idx}-s{s_idx}-{short_digest}"

                span_obj = InternalSpan(
                    span_id=span_id,
                    page_number=page_number,
                    block_index=b_idx,
                    line_index=l_idx,
                    span_index=s_idx,
                    text=span_text,
                    bbox_pt=bbox_pt,
                    origin_pt=origin_pt,
                    line_dir=line_dir,
                    text_angle_deg=angle_deg,
                    writing_mode=wmode,
                    direction=detect_text_direction(span_text),
                    font_name_raw=font_raw,
                    font_family_resolved=resolved_family,
                    font_size_pt=round(font_size_pt, 3),
                    color_hex=color_hex,
                    bold=is_bold,
                    italic=is_italic,
                    flags=flags,
                    ascender=ascender,
                    descender=descender,
                    is_fallback_font=is_fb,
                    fallback_note=fb_note,
                    chars=tuple(chars_list),
                )
                spans_out.append(span_obj)
                spans_by_id[span_id] = span_obj
                all_spans.append(span_obj)

            if not spans_out:
                continue

            lb = line.get("bbox")
            line_text = "".join(s.text for s in spans_out)
            lines_out.append(
                InternalLine(
                    line_id=f"p{page_number}-b{b_idx}-l{l_idx}",
                    page_number=page_number,
                    block_index=b_idx,
                    line_index=l_idx,
                    text=line_text,
                    bbox_pt=(float(lb[0]), float(lb[1]), float(lb[2]), float(lb[3])),
                    line_dir=line_dir,
                    text_angle_deg=angle_deg,
                    direction=detect_text_direction(line_text),
                    spans=tuple(spans_out),
                )
            )

        if not lines_out:
            continue

        bb = block.get("bbox")
        block_text = "\n".join(ln.text for ln in lines_out)
        blocks_out.append(
            InternalBlock(
                block_id=f"p{page_number}-b{b_idx}",
                page_number=page_number,
                block_index=b_idx,
                text=block_text,
                bbox_pt=(float(bb[0]), float(bb[1]), float(bb[2]), float(bb[3])),
                lines=tuple(lines_out),
            )
        )

    non_ws_spans = [s for s in all_spans if s.text.strip()]
    has_text = len(non_ws_spans) > 0
    is_scanned = (not has_text) and (len(page.get_images(full=False)) > 0)

    return InternalPageText(
        page_number=page_number,
        page_width_pt=round(float(page_rect.width), 3),
        page_height_pt=round(float(page_rect.height), 3),
        page_rect=page_rect,
        page_rotation=int(page.rotation) % 360,
        has_extractable_text=has_text,
        is_likely_scanned=is_scanned,
        blocks=tuple(blocks_out),
        spans_by_id=spans_by_id,
        all_spans=tuple(all_spans),
    )


def build_span_style_dict(span: InternalSpan) -> dict:
    return {
        "font_name_raw": span.font_name_raw,
        "font_family_resolved": span.font_family_resolved,
        "font_size_pt": span.font_size_pt,
        "color": span.color_hex,
        "bold": span.bold,
        "italic": span.italic,
        "flags": span.flags,
        "ascender": round(span.ascender, 4),
        "descender": round(span.descender, 4),
        "is_fallback_font": span.is_fallback_font,
        "fallback_note": span.fallback_note,
    }


def serialize_internal_page_text(
    document_id: uuid.UUID,
    internal: InternalPageText,
    *,
    include_chars: bool = False,
) -> dict:
    """Serialize InternalPageText to PageTextExtractionResponse payload."""
    page_rect = internal.page_rect
    serialized_blocks = []
    total_lines = 0
    total_spans = 0

    for block in internal.blocks:
        serialized_lines = []
        for line in block.lines:
            total_lines += 1
            serialized_spans = []
            for span in line.spans:
                total_spans += 1
                chars_payload = None
                if include_chars:
                    chars_payload = [
                        {
                            "index": ch.index,
                            "char": ch.char,
                            "bbox": normalize_box_dict(ch.bbox_pt, page_rect),
                            "bbox_pt": [round(v, 3) for v in ch.bbox_pt],
                            "origin": normalize_point_dict(ch.origin_pt, page_rect),
                            "origin_pt": [round(v, 3) for v in ch.origin_pt],
                        }
                        for ch in span.chars
                    ]

                serialized_spans.append(
                    {
                        "span_id": span.span_id,
                        "page_number": span.page_number,
                        "block_index": span.block_index,
                        "line_index": span.line_index,
                        "span_index": span.span_index,
                        "text": span.text,
                        "char_count": len(span.text),
                        "bbox": normalize_box_dict(span.bbox_pt, page_rect),
                        "bbox_pt": [round(v, 3) for v in span.bbox_pt],
                        "origin": normalize_point_dict(span.origin_pt, page_rect),
                        "origin_pt": [round(v, 3) for v in span.origin_pt],
                        "direction": span.direction,
                        "line_dir": [round(span.line_dir[0], 4), round(span.line_dir[1], 4)],
                        "text_angle_deg": span.text_angle_deg,
                        "writing_mode": span.writing_mode,
                        "style": build_span_style_dict(span),
                        "chars": chars_payload,
                    }
                )

            serialized_lines.append(
                {
                    "line_id": line.line_id,
                    "page_number": line.page_number,
                    "text": line.text,
                    "bbox": normalize_box_dict(line.bbox_pt, page_rect),
                    "bbox_pt": [round(v, 3) for v in line.bbox_pt],
                    "line_dir": [round(line.line_dir[0], 4), round(line.line_dir[1], 4)],
                    "text_angle_deg": line.text_angle_deg,
                    "direction": line.direction,
                    "spans": serialized_spans,
                }
            )

        serialized_blocks.append(
            {
                "block_id": block.block_id,
                "page_number": block.page_number,
                "text": block.text,
                "bbox": normalize_box_dict(block.bbox_pt, page_rect),
                "bbox_pt": [round(v, 3) for v in block.bbox_pt],
                "lines": serialized_lines,
            }
        )

    return {
        "document_id": document_id,
        "page_number": internal.page_number,
        "page_width_pt": internal.page_width_pt,
        "page_height_pt": internal.page_height_pt,
        "page_rotation": internal.page_rotation,
        "has_extractable_text": internal.has_extractable_text,
        "is_likely_scanned": internal.is_likely_scanned,
        "total_blocks": len(serialized_blocks),
        "total_lines": total_lines,
        "total_spans": total_spans,
        "blocks": serialized_blocks,
    }


class PdfTextExtractionService:
    """Extracts structured text, spans, geometry, and styles from user-owned PDFs."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
        font_registry: FontRegistryService | None = None,
    ) -> None:
        self.db = db
        self.editing_service = PdfEditingService(
            db, storage=storage, font_registry=font_registry
        )
        self.registry = font_registry or get_font_registry()

    def extract_page_text(
        self,
        document_id: uuid.UUID,
        page_number: int,
        current_user: User,
        *,
        include_chars: bool = False,
    ) -> dict:
        """Load owned PDF safely and extract structured text for one validated page."""
        _, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        if page_number < 1 or page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {page_number}. Document has {expected_pages} page(s).",
            )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be inspected for text.",
                    )
                internal = extract_page_structure_from_fitz(
                    fitz_doc[page_number - 1],
                    page_number=page_number,
                    registry=self.registry,
                )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Text extraction failed for doc=%s page=%s (%s)",
                document_id,
                page_number,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to extract structured text from PDF page.",
            ) from exc

        return serialize_internal_page_text(
            document_id, internal, include_chars=include_chars
        )
