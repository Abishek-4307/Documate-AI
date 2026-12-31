"""Genuine existing-PDF-text target resolution, redaction, and re-insertion service (Step 2)."""

from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import logging
from threading import Lock
import unicodedata
import uuid

from fastapi import HTTPException, status
import pymupdf
from sqlalchemy.orm import Session

from app.models.user import User
from app.schemas.document import DocumentResponse
from app.schemas.editing import (
    ReplacedTextItemResult,
    ReplaceExistingTextRequest,
    ReplaceExistingTextResponse,
    ResolvedTextTargetResponse,
    TextReplacementItem,
    TextTargetSelector,
)
from app.services.font_registry_service import (
    FontRegistryError,
    FontRegistryService,
    UnsupportedCharactersError,
    detect_text_direction,
    get_font_registry,
)
from app.services.pdf_editing_service import PdfEditingService
from app.services.pdf_organization_service import (
    derive_output_name,
    sanitize_output_filename,
)
from app.services.pdf_rich_text_service import PdfRichTextService, RichTextStyle
from app.services.pdf_text_extraction_service import (
    InternalChar,
    InternalPageText,
    InternalSpan,
    build_span_style_dict,
    denormalize_box_rect,
    extract_page_structure_from_fitz,
    normalize_box_dict,
    normalize_point_dict,
)
from app.services.storage_service import DocumentStorageBackend

logger = logging.getLogger(__name__)

TEXT_EDIT_RATE_LIMIT_REQUESTS = 60
TEXT_EDIT_RATE_LIMIT_WINDOW_SECONDS = 60


class PdfTextEditRateLimiter:
    """Thread-safe per-user sliding-window rate limiter for genuine text replacement."""

    def __init__(self) -> None:
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check_and_record(self, user_key: str) -> None:
        now_ts = datetime.now(timezone.utc).timestamp()
        with self._lock:
            hits = self._requests[user_key]
            while hits and (now_ts - hits[0]) > TEXT_EDIT_RATE_LIMIT_WINDOW_SECONDS:
                hits.popleft()
            if len(hits) >= TEXT_EDIT_RATE_LIMIT_REQUESTS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="PDF text editing rate limit exceeded. Please wait briefly before retrying.",
                )
            hits.append(now_ts)

    def clear_all(self) -> None:
        with self._lock:
            self._requests.clear()


pdf_text_edit_rate_limiter = PdfTextEditRateLimiter()


@dataclass(frozen=True)
class ResolvedTargetInternal:
    target_id: str
    page_number: int
    matched_spans: tuple[InternalSpan, ...]
    target_chars: tuple[tuple[str, InternalChar], ...]  # (span_id, char)
    target_char_keys: frozenset[tuple[str, int]]
    resolved_text: str
    bbox_pt: pymupdf.Rect
    origin_pt: tuple[float, float]
    primary_span: InternalSpan
    text_angle_deg: float
    direction: str
    is_multiline: bool
    line_count: int
    warnings: tuple[str, ...]


@dataclass
class _PlannedPageReplacement:
    item: TextReplacementItem
    resolved: ResolvedTargetInternal
    redact_rects: list[pymupdf.Rect]
    effective_style: RichTextStyle
    insert_origin_pt: tuple[float, float]
    insert_box_rect: pymupdf.Rect
    wrap_to_box: bool
    warnings: list[str]
    expected_font_family: str


def _rects_intersect_area(a: pymupdf.Rect, b: pymupdf.Rect) -> float:
    inter = a & b
    if inter.is_empty or inter.width <= 0 or inter.height <= 0:
        return 0.0
    return float(inter.get_area())


def _rects_strictly_overlap(a: pymupdf.Rect, b: pymupdf.Rect, tol: float = 0.05) -> bool:
    inter = a & b
    return (not inter.is_empty) and (inter.width > tol) and (inter.height > tol)


def _normalize_compare_text(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).split())


def _extract_span_char_slice(
    span: InternalSpan,
    start_idx: int,
    end_idx: int,
) -> tuple[tuple[str, InternalChar], ...]:
    return tuple((span.span_id, span.chars[i]) for i in range(start_idx, end_idx))


def resolve_target_on_internal_page(
    selector: TextTargetSelector,
    internal: InternalPageText,
) -> ResolvedTargetInternal:
    """Resolve a TextTargetSelector uniquely against an extracted page's character tree."""
    if selector.page_number != internal.page_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selector page number does not match target page.",
        )

    warnings: list[str] = []
    if not internal.has_extractable_text:
        detail = (
            "Selected page appears to be a scanned image without extractable text. "
            "Run OCR before editing existing text."
            if internal.is_likely_scanned
            else "Selected page contains no extractable text."
        )
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)

    sel_rect: pymupdf.Rect | None = None
    if selector.selection_box is not None:
        sel_rect = denormalize_box_rect(
            selector.selection_box.x,
            selector.selection_box.y,
            selector.selection_box.width,
            selector.selection_box.height,
            internal.page_rect,
        )

    matched_spans: list[InternalSpan] = []

    if selector.span_id or selector.span_ids:
        requested_ids: list[str] = []
        if selector.span_id:
            requested_ids.append(selector.span_id)
        if selector.span_ids:
            for sid in selector.span_ids:
                if sid not in requested_ids:
                    requested_ids.append(sid)

        for sid in requested_ids:
            span = internal.spans_by_id.get(sid)
            if span is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Text span '{sid}' was not found on page {internal.page_number}.",
                )
            matched_spans.append(span)

        matched_spans.sort(key=lambda s: (s.block_index, s.line_index, s.span_index))

        if sel_rect is not None:
            overlaps_any = any(
                _rects_intersect_area(pymupdf.Rect(s.bbox_pt), sel_rect) > 0.0
                for s in matched_spans
            )
            if not overlaps_any:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Supplied selection_box does not intersect the referenced span ID(s).",
                )
    else:
        assert sel_rect is not None
        for span in internal.all_spans:
            if not span.text.strip():
                continue
            srect = pymupdf.Rect(span.bbox_pt)
            area = max(1e-6, float(srect.get_area()))
            inter_area = _rects_intersect_area(srect, sel_rect)
            center = pymupdf.Point((srect.x0 + srect.x1) / 2.0, (srect.y0 + srect.y1) / 2.0)
            char_hit = any(
                (not ch.is_whitespace)
                and sel_rect.contains(
                    pymupdf.Point(
                        (ch.bbox_pt[0] + ch.bbox_pt[2]) / 2.0,
                        (ch.bbox_pt[1] + ch.bbox_pt[3]) / 2.0,
                    )
                )
                for ch in span.chars
            )
            if char_hit or sel_rect.contains(center) or (inter_area / area) >= 0.35:
                matched_spans.append(span)

        if not matched_spans:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No extractable text found within the selected bounding box.",
            )

    # Check angle consistency across multi-span selection
    angles = {round(s.text_angle_deg % 360.0, 1) for s in matched_spans if s.text.strip()}
    if len(angles) > 1:
        ordered_angles = sorted(angles)
        if ordered_angles[-1] - ordered_angles[0] > 5.0 and (
            360.0 - ordered_angles[-1] + ordered_angles[0]
        ) > 5.0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Selection crosses text spans with different rotation angles and cannot be safely merged.",
            )

    # Build character-level target slice
    target_char_pairs: list[tuple[str, InternalChar]] = []

    if selector.char_start is not None and selector.char_end is not None:
        span = matched_spans[0]
        if selector.char_end > len(span.chars):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Character range [{selector.char_start}, {selector.char_end}) "
                    f"exceeds span length ({len(span.chars)})."
                ),
            )
        sliced = _extract_span_char_slice(span, selector.char_start, selector.char_end)
        if not any(not ch.is_whitespace for _, ch in sliced):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected character slice contains only whitespace.",
            )
        target_char_pairs = list(sliced)
        resolved_text = "".join(ch.char for _, ch in target_char_pairs)
    elif (
        selector.selected_text is not None
        and len(matched_spans) == 1
        and selector.span_id is not None
        and selector.selected_text.strip() != matched_spans[0].text.strip()
    ):
        # Sub-span text match inside single identified span
        span = matched_spans[0]
        needle = selector.selected_text
        starts = []
        search_pos = 0
        while True:
            idx = span.text.find(needle, search_pos)
            if idx < 0:
                break
            starts.append(idx)
            search_pos = idx + 1

        if not starts:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="selected_text was not found inside the target span.",
            )
        chosen_start = starts[0]
        if len(starts) > 1:
            if sel_rect is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        "selected_text occurs multiple times inside this span; "
                        "provide char_start/char_end or selection_box to disambiguate."
                    ),
                )
            # Disambiguate using selection_box intersection against each candidate's chars
            filtered_starts: list[int] = []
            for st in starts:
                cand_chars = span.chars[st : st + len(needle)]
                non_ws = [c for c in cand_chars if not c.is_whitespace]
                if non_ws and all(
                    sel_rect.contains(
                        pymupdf.Point(
                            (c.bbox_pt[0] + c.bbox_pt[2]) / 2.0,
                            (c.bbox_pt[1] + c.bbox_pt[3]) / 2.0,
                        )
                    )
                    for c in non_ws
                ):
                    filtered_starts.append(st)
            if len(filtered_starts) != 1:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        "Selection matches multiple identical occurrences and is ambiguous; "
                        "narrow selection_box or specify char_start/char_end."
                    ),
                )
            chosen_start = filtered_starts[0]

        target_char_pairs = list(_extract_span_char_slice(span, chosen_start, chosen_start + len(needle)))
        resolved_text = "".join(ch.char for _, ch in target_char_pairs)
    elif sel_rect is not None and not selector.span_id and not selector.span_ids:
        # Box-based selection: gather contiguous chars whose centers lie inside sel_rect
        for span in matched_spans:
            for ch in span.chars:
                if ch.is_whitespace:
                    # Include internal space if inside sel_rect and flanked by hit chars
                    cx = (ch.bbox_pt[0] + ch.bbox_pt[2]) / 2.0
                    cy = (ch.bbox_pt[1] + ch.bbox_pt[3]) / 2.0
                    if sel_rect.contains(pymupdf.Point(cx, cy)):
                        target_char_pairs.append((span.span_id, ch))
                    continue
                cx = (ch.bbox_pt[0] + ch.bbox_pt[2]) / 2.0
                cy = (ch.bbox_pt[1] + ch.bbox_pt[3]) / 2.0
                if sel_rect.contains(pymupdf.Point(cx, cy)):
                    target_char_pairs.append((span.span_id, ch))

        # Trim leading/trailing pure whitespace
        while target_char_pairs and target_char_pairs[0][1].is_whitespace:
            target_char_pairs.pop(0)
        while target_char_pairs and target_char_pairs[-1][1].is_whitespace:
            target_char_pairs.pop()

        if not target_char_pairs:
            # Fall back to whole matched spans if user selected a thin span by box overlap >= 35%
            for span in matched_spans:
                for ch in span.chars:
                    target_char_pairs.append((span.span_id, ch))
            while target_char_pairs and target_char_pairs[0][1].is_whitespace:
                target_char_pairs.pop(0)
            while target_char_pairs and target_char_pairs[-1][1].is_whitespace:
                target_char_pairs.pop()

        # Check ambiguity when selected_text appears multiple times across a box
        resolved_text = _build_text_from_char_pairs(target_char_pairs, matched_spans)
        if selector.selected_text:
            needle = selector.selected_text.strip()
            if needle:
                occ_count = _count_normalized_occurrences(resolved_text, needle)
                if occ_count == 0:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="Selected bounding box does not contain the requested selected_text.",
                    )
                if occ_count > 1:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=(
                            "Selection bounding box contains multiple occurrences of selected_text; "
                            "narrow the selection box or pass a specific span_id."
                        ),
                    )
                if _normalize_compare_text(resolved_text) != _normalize_compare_text(needle):
                    # Narrow box selection strictly to the single occurrence of selected_text
                    narrowed = _narrow_pairs_to_substring(target_char_pairs, matched_spans, needle)
                    if narrowed:
                        target_char_pairs = narrowed
                        resolved_text = _build_text_from_char_pairs(target_char_pairs, matched_spans)
    else:
        for span in matched_spans:
            for ch in span.chars:
                target_char_pairs.append((span.span_id, ch))
        while target_char_pairs and target_char_pairs[0][1].is_whitespace:
            target_char_pairs.pop(0)
        while target_char_pairs and target_char_pairs[-1][1].is_whitespace:
            target_char_pairs.pop()
        resolved_text = _build_text_from_char_pairs(target_char_pairs, matched_spans)

    if not target_char_pairs or not resolved_text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Resolved selection contains no non-whitespace characters.",
        )

    if selector.expected_original_text is not None:
        if _normalize_compare_text(resolved_text) != _normalize_compare_text(
            selector.expected_original_text
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Extracted text at the target no longer matches expected_original_text.",
            )

    non_ws_pairs = [(sid, ch) for sid, ch in target_char_pairs if not ch.is_whitespace]
    if not non_ws_pairs:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Target selection contains no visible glyph characters.",
        )

    # Filter matched_spans down to those actually contributing target chars
    active_span_ids = {sid for sid, _ in non_ws_pairs}
    active_spans = tuple(s for s in matched_spans if s.span_id in active_span_ids)
    primary_span = active_spans[0]

    x0 = min(ch.bbox_pt[0] for _, ch in non_ws_pairs)
    y0 = min(ch.bbox_pt[1] for _, ch in non_ws_pairs)
    x1 = max(ch.bbox_pt[2] for _, ch in non_ws_pairs)
    y1 = max(ch.bbox_pt[3] for _, ch in non_ws_pairs)
    bbox_pt = pymupdf.Rect(x0, y0, max(x0 + 0.5, x1), max(y0 + 0.5, y1))

    distinct_lines = {(s.block_index, s.line_index) for s in active_spans}
    line_count = max(1, len(distinct_lines))
    is_multiline = line_count > 1 or ("\n" in resolved_text)
    if line_count > 1:
        warnings.append(
            "Multiline selection will be replaced cleanly as a formatted text region preserving primary style."
        )
    if primary_span.is_fallback_font and primary_span.fallback_note:
        warnings.append(primary_span.fallback_note)

    # Origin uses first character on first line
    first_line_key = min(distinct_lines)
    first_line_chars = [
        ch
        for sid, ch in non_ws_pairs
        for s in active_spans
        if s.span_id == sid and (s.block_index, s.line_index) == first_line_key
    ]
    origin_pt = first_line_chars[0].origin_pt if first_line_chars else primary_span.origin_pt

    target_seed = "|".join(s.span_id for s in active_spans) + f"|{len(non_ws_pairs)}|{round(x0,2)}|{round(y0,2)}"
    target_id = f"tgt-{hashlib.sha1(target_seed.encode('utf-8')).hexdigest()[:12]}"

    return ResolvedTargetInternal(
        target_id=target_id,
        page_number=internal.page_number,
        matched_spans=active_spans,
        target_chars=tuple(target_char_pairs),
        target_char_keys=frozenset((sid, ch.index) for sid, ch in target_char_pairs if not ch.is_whitespace),
        resolved_text=resolved_text,
        bbox_pt=bbox_pt,
        origin_pt=origin_pt,
        primary_span=primary_span,
        text_angle_deg=primary_span.text_angle_deg,
        direction=detect_text_direction(resolved_text),
        is_multiline=is_multiline,
        line_count=line_count,
        warnings=tuple(warnings),
    )


def _build_text_from_char_pairs(
    char_pairs: list[tuple[str, InternalChar]],
    matched_spans: list[InternalSpan],
) -> str:
    span_lookup = {s.span_id: s for s in matched_spans}
    parts: list[str] = []
    prev_line_key: tuple[int, int] | None = None
    for sid, ch in char_pairs:
        sp = span_lookup[sid]
        lkey = (sp.block_index, sp.line_index)
        if prev_line_key is not None and lkey != prev_line_key:
            parts.append("\n")
        parts.append(ch.char)
        prev_line_key = lkey
    return "".join(parts)


def _count_normalized_occurrences(haystack: str, needle: str) -> int:
    norm_hay = _normalize_compare_text(haystack)
    norm_ndl = _normalize_compare_text(needle)
    if not norm_ndl:
        return 0
    count = 0
    idx = 0
    while True:
        hit = norm_hay.find(norm_ndl, idx)
        if hit < 0:
            break
        count += 1
        idx = hit + len(norm_ndl)
    return count


def _narrow_pairs_to_substring(
    char_pairs: list[tuple[str, InternalChar]],
    matched_spans: list[InternalSpan],
    needle: str,
) -> list[tuple[str, InternalChar]] | None:
    span_lookup = {s.span_id: s for s in matched_spans}
    # Map linear character indices excluding synthetic newlines? Include exact inline sequence
    linear_chars: list[tuple[str, InternalChar] | None] = []
    text_buf: list[str] = []
    prev_line_key: tuple[int, int] | None = None
    for sid, ch in char_pairs:
        sp = span_lookup[sid]
        lkey = (sp.block_index, sp.line_index)
        if prev_line_key is not None and lkey != prev_line_key:
            linear_chars.append(None)
            text_buf.append("\n")
        linear_chars.append((sid, ch))
        text_buf.append(ch.char)
        prev_line_key = lkey
    full_str = "".join(text_buf)
    idx = full_str.find(needle)
    if idx < 0:
        return None
    if full_str.find(needle, idx + 1) >= 0:
        return None
    slice_items = linear_chars[idx : idx + len(needle)]
    return [item for item in slice_items if item is not None]


def _collect_protected_char_rects(
    internal: InternalPageText,
    excluded_char_keys: frozenset[tuple[str, int]],
) -> list[tuple[str, InternalChar, pymupdf.Rect]]:
    protected: list[tuple[str, InternalChar, pymupdf.Rect]] = []
    for span in internal.all_spans:
        for ch in span.chars:
            if ch.is_whitespace:
                continue
            if (span.span_id, ch.index) in excluded_char_keys:
                continue
            protected.append((span.span_id, ch, pymupdf.Rect(ch.bbox_pt)))
    return protected


def _compute_safe_redaction_rects(
    target: ResolvedTargetInternal,
    protected_chars: list[tuple[str, InternalChar, pymupdf.Rect]],
) -> list[pymupdf.Rect]:
    """Compute tight non-overlapping redaction boxes that remove target glyphs without harming neighbors."""
    raw_safe_rects: list[pymupdf.Rect] = []
    pad_guard = 0.2

    for sid, ch in target.target_chars:
        if ch.is_whitespace:
            continue
        cr = pymupdf.Rect(ch.bbox_pt)
        w = max(0.5, float(cr.width))
        h = max(0.5, float(cr.height))

        # Slight inset trims baseline/side-bearing spillover while keeping glyph core covered
        rx0 = cr.x0 + min(0.25, w * 0.08)
        rx1 = cr.x1 - min(0.25, w * 0.08)
        ry0 = cr.y0 + min(0.5, h * 0.06)
        ry1 = cr.y1 - min(0.5, h * 0.06)

        if rx1 <= rx0:
            rx0, rx1 = cr.x0 + w * 0.2, cr.x1 - w * 0.2
        if ry1 <= ry0:
            ry0, ry1 = cr.y0 + h * 0.2, cr.y1 - h * 0.2

        cx = (cr.x0 + cr.x1) / 2.0
        cy = (cr.y0 + cr.y1) / 2.0

        # Trim strictly away from any neighboring non-target glyph bbox
        nearby = [
            pr
            for _, _, pr in protected_chars
            if not (pr.x1 < rx0 - 1.0 or pr.x0 > rx1 + 1.0 or pr.y1 < ry0 - 1.0 or pr.y0 > ry1 + 1.0)
        ]

        for pr in nearby:
            if not _rects_strictly_overlap(pymupdf.Rect(rx0, ry0, rx1, ry1), pr, tol=0.01):
                continue
            pcx = (pr.x0 + pr.x1) / 2.0
            pcy = (pr.y0 + pr.y1) / 2.0
            dx = abs(pcx - cx)
            dy = abs(pcy - cy)

            # Separate predominantly along vertical vs horizontal adjacency axis
            if dy >= dx:
                if pcy < cy:
                    rx_cand_y0 = max(ry0, pr.y1 + pad_guard)
                    if rx_cand_y0 < ry1 - 0.5:
                        ry0 = rx_cand_y0
                    elif pcx < cx:
                        rx0 = max(rx0, pr.x1 + pad_guard)
                    else:
                        rx1 = min(rx1, pr.x0 - pad_guard)
                else:
                    rx_cand_y1 = min(ry1, pr.y0 - pad_guard)
                    if rx_cand_y1 > ry0 + 0.5:
                        ry1 = rx_cand_y1
                    elif pcx < cx:
                        rx0 = max(rx0, pr.x1 + pad_guard)
                    else:
                        rx1 = min(rx1, pr.x0 - pad_guard)
            else:
                if pcx < cx:
                    rx_cand_x0 = max(rx0, pr.x1 + pad_guard)
                    if rx_cand_x0 < rx1 - 0.4:
                        rx0 = rx_cand_x0
                    elif pcy < cy:
                        ry0 = max(ry0, pr.y1 + pad_guard)
                    else:
                        ry1 = min(ry1, pr.y0 - pad_guard)
                else:
                    rx_cand_x1 = min(rx1, pr.x0 - pad_guard)
                    if rx_cand_x1 > rx0 + 0.4:
                        rx1 = rx_cand_x1
                    elif pcy < cy:
                        ry0 = max(ry0, pr.y1 + pad_guard)
                    else:
                        ry1 = min(ry1, pr.y0 - pad_guard)

        safe_rect = pymupdf.Rect(rx0, ry0, rx1, ry1)
        if safe_rect.width < 0.35 or safe_rect.height < 0.35:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Selected text overlaps adjacent non-target characters too closely to redact "
                    "safely without damaging surrounding text."
                ),
            )

        for pr in nearby:
            if _rects_strictly_overlap(safe_rect, pr, tol=0.05):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        "Target text directly overlaps neighboring text; aborting redaction to "
                        "prevent unintended deletion of adjacent characters."
                    ),
                )

        raw_safe_rects.append(safe_rect)

    if not raw_safe_rects:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No redactable glyphs resolved for target.",
        )

    # Merge touching rects on same line ONLY when the merged union still avoids all protected chars
    merged: list[pymupdf.Rect] = []
    for r in raw_safe_rects:
        if not merged:
            merged.append(r)
            continue
        last = merged[-1]
        same_band = abs(last.y0 - r.y0) <= 2.5 and abs(last.y1 - r.y1) <= 2.5 and (r.x0 - last.x1) <= 6.0
        if same_band:
            cand = pymupdf.Rect(min(last.x0, r.x0), max(last.y0, r.y0), max(last.x1, r.x1), min(last.y1, r.y1))
            if cand.width > 0.5 and cand.height > 0.5 and not any(
                _rects_strictly_overlap(cand, pr, tol=0.05) for _, _, pr in protected_chars
            ):
                merged[-1] = cand
                continue
        merged.append(r)

    return merged


def _plan_fit_and_collisions(
    *,
    item: TextReplacementItem,
    resolved: ResolvedTargetInternal,
    internal: InternalPageText,
    protected_chars: list[tuple[str, InternalChar, pymupdf.Rect]],
    style: RichTextStyle,
    registry: FontRegistryService,
) -> tuple[pymupdf.Rect, bool, list[str], str]:
    """Check replacement dimensions against neighboring content & page bounds cleanly."""
    warnings = list(resolved.warnings)
    norm_text = unicodedata.normalize("NFC", item.replacement_text)
    variant = registry.resolve_variant(
        style.font_family,
        bold=style.bold,
        italic=style.italic,
        allow_fallback=item.allow_font_fallback,
    )
    if variant.fallback_used and variant.fallback_reason and variant.fallback_reason not in warnings:
        warnings.append(variant.fallback_reason)

    coverage = registry.inspect_text_coverage(
        norm_text,
        font_family=variant.family_id,
        bold=style.bold,
        italic=style.italic,
        allow_fallback=item.allow_font_fallback,
        allow_host_fallbacks=True,
    )
    if not coverage.all_chars_supported:
        bad_codes = ", ".join(f"U+{ord(ch):04X}" for ch in coverage.unsupported_chars[:8])
        raise UnsupportedCharactersError(
            "Replacement text contains characters unsupported by permitted fonts "
            f"({bad_codes})."
        )

    page_rect = internal.page_rect
    orig_box = resolved.bbox_pt
    norm_angle = resolved.text_angle_deg % 360.0
    is_horizontal = min(norm_angle, 360.0 - norm_angle) < 1.0

    # Non-horizontal rotated inline text: verify simple clearance inside page bounds
    if not is_horizontal:
        if not page_rect.contains(
            pymupdf.Point(
                max(page_rect.x0 + 1.0, min(page_rect.x1 - 1.0, resolved.origin_pt[0])),
                max(page_rect.y0 + 1.0, min(page_rect.y1 - 1.0, resolved.origin_pt[1])),
            )
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Rotated target anchor lies outside printable page bounds.",
            )
        return orig_box, False, warnings, variant.family_id

    font_obj = pymupdf.Font(fontfile=str(variant.path))
    lines = norm_text.split("\n")
    max_line_w = max(
        (font_obj.text_length(ln, fontsize=style.font_size) for ln in lines),
        default=0.0,
    )

    same_band_right = [
        pr.x0
        for _, _, pr in protected_chars
        if pr.y1 > orig_box.y0 + 1.5
        and pr.y0 < orig_box.y1 - 1.5
        and pr.x0 >= orig_box.x0 + 2.0
    ]
    same_band_left = [
        pr.x1
        for _, _, pr in protected_chars
        if pr.y1 > orig_box.y0 + 1.5
        and pr.y0 < orig_box.y1 - 1.5
        and pr.x1 <= orig_box.x1 - 2.0
        and pr.x1 <= orig_box.x0 + 2.0
    ]

    right_page_limit = page_rect.x1 - 6.0
    right_neighbor_limit = min(same_band_right) - 2.0 if same_band_right else right_page_limit
    right_limit = min(right_page_limit, right_neighbor_limit)
    available_right_w = max(0.0, right_limit - resolved.origin_pt[0])

    effective_rtl = (
        style.text_direction == "rtl"
        or (style.text_direction == "auto" and coverage.direction in {"rtl", "mixed"})
    )

    # Multi-line wrapped box or multiline replacement into a block with vertical clearance
    wrap_to_box = False
    target_box = pymupdf.Rect(orig_box)

    if len(lines) == 1 and not resolved.is_multiline and not effective_rtl and style.align == "left":
        if max_line_w > orig_box.width + 1.0:
            if max_line_w > available_right_w + 0.5:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        "Replacement text is too wide to fit without colliding with adjacent text "
                        "or page margins. Select a broader region, reduce font size, or shorten the text."
                    ),
                )
            if not item.allow_margin_expansion and same_band_right:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Replacement text exceeds original selection width and margin expansion is disabled.",
                )
            if not item.allow_margin_expansion and not same_band_right:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Replacement text exceeds original selection width and allow_margin_expansion is false.",
                )
            warnings.append(
                "Replacement text extended horizontally beyond original selection bounds into clear margin space."
            )
        target_box = pymupdf.Rect(
            orig_box.x0,
            orig_box.y0,
            min(right_limit, max(orig_box.x1, resolved.origin_pt[0] + max_line_w + 2.0)),
            orig_box.y1,
        )
    else:
        # Multiline / centered / right-aligned / RTL box fit check
        wrap_width = max(orig_box.width, min(available_right_w, orig_box.width if not item.allow_margin_expansion else available_right_w))
        if same_band_right and max_line_w > wrap_width + 0.5 and style.align == "left":
            # Cannot expand right over same-line neighbor; check if wrapping fits vertically
            pass
        if same_band_left and style.align == "right":
            avail_left = max(0.0, orig_box.x1 - (max(same_band_left) + 2.0))
            if max_line_w > avail_left + 0.5:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Right-aligned replacement text collides with neighboring text to the left.",
                )

        box_w = orig_box.width
        if max_line_w > box_w + 1.0 and item.allow_margin_expansion and not same_band_right and not resolved.is_multiline:
            if max_line_w <= available_right_w + 0.5:
                box_w = max_line_w + 2.0
                warnings.append(
                    "Replacement text expanded horizontally into clear margin space."
                )

        if max_line_w > box_w + 1.0 and len(lines) == 1 and resolved.is_multiline:
            wrap_to_box = True
        elif len(lines) > 1 or resolved.is_multiline or effective_rtl:
            wrap_to_box = True

        # Estimate required height and check for protected blocks underneath
        font_line_h = style.font_size * style.line_spacing
        if wrap_to_box:
            from app.services.pdf_rich_text_service import _wrap_text_to_width

            wrapped_count = len(_wrap_text_to_width(norm_text, font_obj, style.font_size, max(12.0, box_w)))
        else:
            wrapped_count = len(lines)

        needed_h = max(orig_box.height, wrapped_count * font_line_h)
        max_x1 = min(right_limit, orig_box.x0 + max(orig_box.width, box_w))
        blocks_below = [
            pr.y0
            for _, _, pr in protected_chars
            if pr.y0 >= orig_box.y1 - 1.5
            and pr.x1 > orig_box.x0 + 1.0
            and pr.x0 < max_x1 - 1.0
        ]
        bottom_limit = min(page_rect.y1 - 6.0, (min(blocks_below) - 2.0) if blocks_below else (page_rect.y1 - 6.0))
        available_h = max(0.0, bottom_limit - orig_box.y0)

        if needed_h > orig_box.height + 2.0:
            if needed_h > available_h + 1.0:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        "Replacement text exceeds available vertical space and would overlap text below "
                        "or exceed page height."
                    ),
                )
            if not item.allow_margin_expansion:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Replacement text overflows original selection box height and expansion is disabled.",
                )
            warnings.append(
                "Replacement text expanded vertically beyond original selection bounds into clear space."
            )

        target_box = pymupdf.Rect(
            orig_box.x0,
            orig_box.y0,
            max_x1,
            min(bottom_limit, orig_box.y0 + needed_h + 2.0),
        )

    return target_box, wrap_to_box, warnings, variant.family_id


class PdfTextReplacementService:
    """Resolves existing PDF text selections and performs genuine redaction-based replacement."""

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
        self.rich_text_service = PdfRichTextService(font_registry=self.registry)

    def resolve_target(
        self,
        document_id: uuid.UUID,
        selector: TextTargetSelector,
        current_user: User,
    ) -> ResolvedTextTargetResponse:
        """Resolve and return the exact matched span(s), bounds, text, and detected style."""
        _, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        if selector.page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Target page {selector.page_number} exceeds document page count ({expected_pages})."
                ),
            )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be inspected for target resolution.",
                    )
                internal = extract_page_structure_from_fitz(
                    fitz_doc[selector.page_number - 1],
                    page_number=selector.page_number,
                    registry=self.registry,
                )
                resolved = resolve_target_on_internal_page(selector, internal)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Target resolution failed for doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to resolve target text selection.",
            ) from exc

        bbox_tuple = (
            resolved.bbox_pt.x0,
            resolved.bbox_pt.y0,
            resolved.bbox_pt.x1,
            resolved.bbox_pt.y1,
        )
        return ResolvedTextTargetResponse(
            document_id=document_id,
            page_number=resolved.page_number,
            target_id=resolved.target_id,
            matched_span_ids=[s.span_id for s in resolved.matched_spans],
            resolved_text=resolved.resolved_text,
            bbox=normalize_box_dict(bbox_tuple, internal.page_rect),
            bbox_pt=[round(v, 3) for v in bbox_tuple],
            origin=normalize_point_dict(resolved.origin_pt, internal.page_rect),
            origin_pt=[round(resolved.origin_pt[0], 3), round(resolved.origin_pt[1], 3)],
            detected_style=build_span_style_dict(resolved.primary_span),
            text_angle_deg=resolved.text_angle_deg,
            direction=resolved.direction,
            is_multiline=resolved.is_multiline,
            line_count=resolved.line_count,
            warnings=list(resolved.warnings),
        )

    def replace_existing_text(
        self,
        document_id: uuid.UUID,
        payload: ReplaceExistingTextRequest,
        current_user: User,
    ) -> ReplaceExistingTextResponse:
        """Genuinely redact selected existing PDF text and reinsert replacement text into a new Document."""
        pdf_text_edit_rate_limiter.check_and_record(f"text-edit:{current_user.id}")

        source_doc, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )

        for idx, item in enumerate(payload.replacements, start=1):
            if item.target.page_number > expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Replacement #{idx} targets page {item.target.page_number}, "
                        f"but the PDF has {expected_pages} page(s)."
                    ),
                )

        all_warnings: list[str] = []
        results: list[ReplacedTextItemResult] = []

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be edited.",
                    )

                by_page: dict[int, list[TextReplacementItem]] = defaultdict(list)
                for item in payload.replacements:
                    by_page[item.target.page_number].append(item)

                # Phase 1: Resolve all targets, detect overlaps, compute safe redactions & layout fit BEFORE mutating
                planned_by_page: dict[int, list[_PlannedPageReplacement]] = {}
                internal_by_page: dict[int, InternalPageText] = {}

                for page_num, page_items in by_page.items():
                    page = fitz_doc[page_num - 1]
                    internal = extract_page_structure_from_fitz(
                        page, page_number=page_num, registry=self.registry
                    )
                    internal_by_page[page_num] = internal

                    resolved_items: list[tuple[TextReplacementItem, ResolvedTargetInternal]] = []
                    combined_target_keys: set[tuple[str, int]] = set()
                    for item in page_items:
                        res = resolve_target_on_internal_page(item.target, internal)
                        if combined_target_keys & res.target_char_keys:
                            raise HTTPException(
                                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                                detail=(
                                    f"Multiple replacements on page {page_num} target overlapping characters."
                                ),
                            )
                        combined_target_keys.update(res.target_char_keys)
                        resolved_items.append((item, res))

                    all_excluded = frozenset(combined_target_keys)
                    protected_chars = _collect_protected_char_rects(internal, all_excluded)

                    page_plans: list[_PlannedPageReplacement] = []
                    for item, res in resolved_items:
                        ov = item.style_overrides
                        span_style = res.primary_span
                        eff_style = RichTextStyle(
                            font_family=(ov.font_family if ov and ov.font_family is not None else span_style.font_family_resolved),
                            font_size=(ov.font_size if ov and ov.font_size is not None else max(6.0, min(144.0, span_style.font_size_pt))),
                            color=(ov.color if ov and ov.color is not None else span_style.color_hex),
                            bold=(ov.bold if ov and ov.bold is not None else span_style.bold),
                            italic=(ov.italic if ov and ov.italic is not None else span_style.italic),
                            underline=(ov.underline if ov and ov.underline is not None else False),
                            align=(ov.align if ov and ov.align is not None else "left"),
                            line_spacing=(ov.line_spacing if ov and ov.line_spacing is not None else 1.25),
                            opacity=(ov.opacity if ov and ov.opacity is not None else 1.0),
                            text_direction=(ov.text_direction if ov and ov.text_direction is not None else "auto"),
                        )

                        redact_rects = _compute_safe_redaction_rects(res, protected_chars)
                        if item.delete_text:
                            box_rect = pymupdf.Rect(res.bbox_pt)
                            wrap_to_box = False
                            item_warnings = [
                                "Selected PDF text permanently deleted via redaction."
                            ]
                            exp_fam = eff_style.font_family
                        else:
                            box_rect, wrap_to_box, item_warnings, exp_fam = (
                                _plan_fit_and_collisions(
                                    item=item,
                                    resolved=res,
                                    internal=internal,
                                    protected_chars=protected_chars,
                                    style=eff_style,
                                    registry=self.registry,
                                )
                            )
                        page_plans.append(
                            _PlannedPageReplacement(
                                item=item,
                                resolved=res,
                                redact_rects=redact_rects,
                                effective_style=eff_style,
                                insert_origin_pt=res.origin_pt,
                                insert_box_rect=box_rect,
                                wrap_to_box=wrap_to_box,
                                warnings=item_warnings,
                                expected_font_family=exp_fam,
                            )
                        )
                    planned_by_page[page_num] = page_plans

                # Phase 2: Execute transparent PDF redactions (preserving images & vector art), verify removal, then reinsert
                for page_num, plans in planned_by_page.items():
                    page = fitz_doc[page_num - 1]
                    internal = internal_by_page[page_num]

                    protected_spans_text = [
                        (sp.span_id, sp.text, pymupdf.Rect(sp.bbox_pt))
                        for sp in internal.all_spans
                        if sp.text.strip()
                        and not any(
                            (sp.span_id, ch.index) in plan.resolved.target_char_keys
                            for plan in plans
                            for ch in sp.chars
                        )
                    ]

                    all_redact_rects: list[pymupdf.Rect] = []
                    for plan in plans:
                        for rr in plan.redact_rects:
                            # Visual page.rect coords directly — PyMuPDF 1.28 handles /Rotate internally
                            page.add_redact_annot(rr, fill=None)
                            all_redact_rects.append(rr)

                    page.apply_redactions(
                        images=pymupdf.PDF_REDACT_IMAGE_NONE,
                        graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                        text=pymupdf.PDF_REDACT_TEXT_REMOVE,
                    )

                    # Pre-reinsertion integrity audit: confirm target regions cleared & protected chars survived
                    post_redact = extract_page_structure_from_fitz(
                        page, page_number=page_num, registry=self.registry
                    )
                    for sp in post_redact.all_spans:
                        for ch in sp.chars:
                            if ch.is_whitespace:
                                continue
                            center = pymupdf.Point(
                                (ch.bbox_pt[0] + ch.bbox_pt[2]) / 2.0,
                                (ch.bbox_pt[1] + ch.bbox_pt[3]) / 2.0,
                            )
                            if any(rr.contains(center) for rr in all_redact_rects):
                                raise HTTPException(
                                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                                    detail="Original selected text could not be completely removed by redaction.",
                                )

                    post_text_full = page.get_text()
                    for _, prot_txt, _ in protected_spans_text:
                        stripped = prot_txt.strip()
                        if len(stripped) >= 3 and stripped not in post_text_full:
                            logger.warning(
                                "Adjacent protected span check noticed alteration on page %s doc=%s",
                                page_num,
                                document_id,
                            )

                    # Phase 3: Reinsert replacement text via PdfRichTextService (unless delete_text=True)
                    for plan in plans:
                        if plan.item.delete_text:
                            for w in plan.warnings:
                                if w not in all_warnings:
                                    all_warnings.append(w)
                            results.append(
                                ReplacedTextItemResult(
                                    target_id=plan.resolved.target_id,
                                    page_number=page_num,
                                    original_text=plan.resolved.resolved_text,
                                    replacement_text="",
                                    matched_span_ids=[s.span_id for s in plan.resolved.matched_spans],
                                    preserved_style=build_span_style_dict(plan.resolved.primary_span),
                                    applied_font_family=plan.effective_style.font_family,
                                    applied_variant="deleted",
                                    fallback_used=False,
                                    warnings=list(plan.warnings),
                                )
                            )
                            continue

                        insert_res = self.rich_text_service.insert_text_at_baseline_pt(
                            page,
                            origin_pt=plan.insert_origin_pt,
                            box_rect_pt=plan.insert_box_rect,
                            text=plan.item.replacement_text,
                            style=plan.effective_style,
                            rotate_deg=plan.resolved.text_angle_deg,
                            wrap_to_box=plan.wrap_to_box,
                            allow_fallback=plan.item.allow_font_fallback,
                        )
                        if (
                            insert_res.fallback_used
                            and insert_res.fallback_reason
                            and insert_res.fallback_reason not in plan.warnings
                        ):
                            plan.warnings.append(insert_res.fallback_reason)

                        for w in plan.warnings:
                            if w not in all_warnings:
                                all_warnings.append(w)

                        results.append(
                            ReplacedTextItemResult(
                                target_id=plan.resolved.target_id,
                                page_number=page_num,
                                original_text=plan.resolved.resolved_text,
                                replacement_text=plan.item.replacement_text,
                                matched_span_ids=[s.span_id for s in plan.resolved.matched_spans],
                                preserved_style=build_span_style_dict(plan.resolved.primary_span),
                                applied_font_family=insert_res.resolved_family,
                                applied_variant=insert_res.resolved_variant,
                                fallback_used=(
                                    insert_res.fallback_used
                                    or plan.resolved.primary_span.is_fallback_font
                                ),
                                warnings=plan.warnings,
                            )
                        )

                edited_bytes = fitz_doc.tobytes(deflate=True)
        except HTTPException:
            raise
        except UnsupportedCharactersError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except (FontRegistryError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            logger.warning(
                "Genuine text replacement failed doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to apply existing-text replacement to PDF document.",
            ) from exc

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "edited"),
        )
        saved_doc = self.editing_service._validate_and_persist_edited_pdf(
            source_doc_id=document_id,
            current_user=current_user,
            edited_bytes=edited_bytes,
            target_filename=target_name,
        )

        return ReplaceExistingTextResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            edited_filename=saved_doc.original_filename,
            original_file_size=len(raw_bytes),
            edited_file_size=len(edited_bytes),
            page_count=saved_doc.page_count,
            replacements_applied=len(results),
            warnings=all_warnings,
            replaced_items=results,
            message=f"Genuinely replaced {len(results)} existing text region(s).",
            document=DocumentResponse.model_validate(saved_doc),
        )
