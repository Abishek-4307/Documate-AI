"""Reusable backend rich-text PDF insertion engine built on PyMuPDF and FontRegistryService."""

from dataclasses import dataclass
import html
import logging
from pathlib import Path
import unicodedata

import pymupdf

from app.services.font_registry_service import (
    FontNotFoundError,
    FontRegistryError,
    FontRegistryService,
    ResolvedFontVariant,
    TextScriptCoverage,
    UnsupportedCharactersError,
    get_font_registry,
)

logger = logging.getLogger(__name__)

MIN_FONT_SIZE_PT = 6.0
MAX_FONT_SIZE_PT = 144.0
MIN_LINE_SPACING = 0.8
MAX_LINE_SPACING = 3.0

TEXT_ALIGN_MAP = {
    "left": pymupdf.TEXT_ALIGN_LEFT,
    "center": pymupdf.TEXT_ALIGN_CENTER,
    "right": pymupdf.TEXT_ALIGN_RIGHT,
    "justify": pymupdf.TEXT_ALIGN_JUSTIFY,
}

CSS_ALIGN_MAP = {
    "left": "left",
    "center": "center",
    "right": "right",
    "justify": "justify",
}


@dataclass(frozen=True)
class RichTextStyle:
    """Validated styling configuration for PDF rich-text insertion."""

    font_family: str = "liberation_sans"
    font_size: float = 14.0
    color: str = "#0f172a"
    bold: bool = False
    italic: bool = False
    underline: bool = False
    align: str = "left"
    line_spacing: float = 1.25
    opacity: float = 1.0
    text_direction: str = "auto"  # "auto" | "ltr" | "rtl"


@dataclass(frozen=True)
class RichTextInsertionResult:
    """Metadata describing the actual PDF text emission performed."""

    engine: str  # "direct_ttf" | "story_htmlbox"
    resolved_family: str
    resolved_variant: str
    direction: str
    scripts: tuple[str, ...]
    fallback_used: bool
    fallback_reason: str | None
    line_count: int


def hex_to_rgb_tuple(hex_color: str) -> tuple[float, float, float]:
    """Convert #rrggbb hex string to normalized RGB floats in [0.0, 1.0]."""
    stripped = hex_color.lstrip("#")
    if len(stripped) != 6:
        raise ValueError("Color must be a 6-digit hex value like #0f172a.")
    return (
        int(stripped[0:2], 16) / 255.0,
        int(stripped[2:4], 16) / 255.0,
        int(stripped[4:6], 16) / 255.0,
    )


def _norm_to_pdf_rect(
    page_rect: pymupdf.Rect,
    x: float,
    y: float,
    width: float,
    height: float,
) -> pymupdf.Rect:
    """Map normalized [0, 1] box coordinates onto PyMuPDF visual page.rect."""
    x0 = min(page_rect.x1 - 1.0, page_rect.x0 + x * page_rect.width)
    y0 = min(page_rect.y1 - 1.0, page_rect.y0 + y * page_rect.height)
    x1 = min(page_rect.x1, page_rect.x0 + min(1.0, x + width) * page_rect.width)
    y1 = min(page_rect.y1, page_rect.y0 + min(1.0, y + height) * page_rect.height)
    return pymupdf.Rect(x0, y0, max(x0 + 1.0, x1), max(y0 + 1.0, y1))


def _wrap_text_to_width(
    text: str,
    font: pymupdf.Font,
    font_size: float,
    max_width: float,
) -> list[tuple[str, bool]]:
    """Wrap multiline text into `(line_text, is_paragraph_end)` pairs fitting max_width."""
    wrapped: list[tuple[str, bool]] = []
    paragraphs = text.split("\n")
    safe_width = max(4.0, max_width)

    for para in paragraphs:
        if para == "":
            wrapped.append(("", True))
            continue

        words = para.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if font.text_length(candidate, fontsize=font_size) <= safe_width:
                current = candidate
                continue

            if current:
                wrapped.append((current, False))
                current = ""

            # Hard-break single long token if wider than max_width
            if font.text_length(word, fontsize=font_size) <= safe_width:
                current = word
            else:
                chunk = ""
                for ch in word:
                    test_chunk = chunk + ch
                    if chunk and font.text_length(test_chunk, fontsize=font_size) > safe_width:
                        wrapped.append((chunk, False))
                        chunk = ch
                    else:
                        chunk = test_chunk
                current = chunk

        wrapped.append((current, True))

    return wrapped


def _draw_underline_stroke(
    page: pymupdf.Page,
    x0: float,
    x1: float,
    baseline_y: float,
    font_size: float,
    color_rgb: tuple[float, float, float],
    opacity: float,
) -> None:
    if x1 <= x0 + 0.5:
        return
    underline_y = baseline_y + max(0.8, font_size * 0.12)
    shape = page.new_shape()
    shape.draw_line(pymupdf.Point(x0, underline_y), pymupdf.Point(x1, underline_y))
    shape.finish(
        color=color_rgb,
        width=max(0.6, font_size * 0.06),
        stroke_opacity=opacity,
    )
    shape.commit(overlay=True)


class PdfRichTextService:
    """Inserts formatted, selectable PDF text objects onto PyMuPDF pages."""

    def __init__(self, font_registry: FontRegistryService | None = None) -> None:
        self.registry = font_registry or get_font_registry()

    def _validate_and_analyze(
        self,
        text: str,
        style: RichTextStyle,
        *,
        strict_glyphs: bool,
        allow_fallback: bool,
        allow_host_fallbacks: bool,
    ) -> tuple[str, ResolvedFontVariant, TextScriptCoverage]:
        normalized = unicodedata.normalize("NFC", text or "")
        if not normalized.strip():
            raise ValueError("Text content must not be empty.")
        if not (MIN_FONT_SIZE_PT <= style.font_size <= MAX_FONT_SIZE_PT):
            raise ValueError(
                f"Font size must be between {MIN_FONT_SIZE_PT} and {MAX_FONT_SIZE_PT} pt."
            )
        if not (MIN_LINE_SPACING <= style.line_spacing <= MAX_LINE_SPACING):
            raise ValueError(
                f"Line spacing must be between {MIN_LINE_SPACING} and {MAX_LINE_SPACING}."
            )
        if not (0.05 <= style.opacity <= 1.0):
            raise ValueError("Opacity must be between 0.05 and 1.0.")
        if style.align not in TEXT_ALIGN_MAP:
            raise ValueError(f"Unsupported text alignment '{style.align}'.")
        hex_to_rgb_tuple(style.color)

        variant = self.registry.resolve_variant(
            style.font_family,
            bold=style.bold,
            italic=style.italic,
            allow_fallback=allow_fallback,
        )
        coverage = self.registry.inspect_text_coverage(
            normalized,
            font_family=variant.family_id,
            bold=style.bold,
            italic=style.italic,
            allow_fallback=allow_fallback,
            allow_host_fallbacks=allow_host_fallbacks,
        )
        if strict_glyphs and not coverage.all_chars_supported:
            bad_codes = ", ".join(f"U+{ord(ch):04X}" for ch in coverage.unsupported_chars[:8])
            raise UnsupportedCharactersError(
                "Text contains characters not supported by the selected font or available "
                f"fallback fonts ({bad_codes})."
            )
        return normalized, variant, coverage

    def _effective_direction(self, style: RichTextStyle, coverage: TextScriptCoverage) -> str:
        if style.text_direction in {"ltr", "rtl"}:
            return style.text_direction
        if coverage.direction in {"rtl", "mixed"}:
            return "rtl"
        return "ltr"

    def _insert_with_story_htmlbox(
        self,
        page: pymupdf.Page,
        target_rect: pymupdf.Rect,
        text: str,
        style: RichTextStyle,
        variant: ResolvedFontVariant,
        coverage: TextScriptCoverage,
    ) -> RichTextInsertionResult:
        """Render complex/multilingual/RTL text via PyMuPDF Story + verified font archive."""
        archive_files: list[tuple[Path, str]] = self.registry.get_bundled_archive_files()
        archived_names: set[str] = {name for _, name in archive_files}
        host_fallbacks = self.registry.discover_host_fallbacks()

        fam_entry, _, _ = self.registry.resolve_font_family(variant.family_id, allow_fallback=True)
        css_rules: list[str] = []
        primary_css_name = "DocPrimary"

        for v_key, css_weight, css_style in (
            ("regular", "normal", "normal"),
            ("bold", "bold", "normal"),
            ("italic", "normal", "italic"),
            ("bold_italic", "bold", "italic"),
        ):
            asset = fam_entry.variants.get(v_key)
            if (
                asset
                and asset.available
                and asset.checksum_valid
                and asset.embedding_permitted
            ):
                css_rules.append(
                    f"@font-face {{ font-family: '{primary_css_name}'; "
                    f"font-weight: {css_weight}; font-style: {css_style}; "
                    f"src: url('{asset.path.name}'); }}"
                )

        stack_names: list[str] = [f"'{primary_css_name}'"]
        if fam_entry.family_id != "noto_sans":
            try:
                noto_var = self.registry.resolve_variant(
                    "noto_sans", bold=style.bold, italic=style.italic, allow_fallback=True
                )
                css_rules.append(
                    f"@font-face {{ font-family: 'DocNoto'; src: url('{noto_var.path.name}'); }}"
                )
                stack_names.append("'DocNoto'")
            except FontRegistryError:
                pass

        for hf in coverage.host_fallbacks_used or tuple(host_fallbacks.values()):
            if hf.filename not in archived_names:
                archive_files.append((hf.path, hf.filename))
                archived_names.add(hf.filename)
            css_font_name = f"DocHost_{hf.script}"
            css_rules.append(
                f"@font-face {{ font-family: '{css_font_name}'; src: url('{hf.filename}'); }}"
            )
            if f"'{css_font_name}'" not in stack_names:
                stack_names.append(f"'{css_font_name}'")

        stack_names.append("sans-serif")
        font_stack = ", ".join(stack_names)

        eff_dir = self._effective_direction(style, coverage)
        align_css = CSS_ALIGN_MAP[style.align]
        if eff_dir == "rtl" and style.align == "left":
            align_css = "right"

        weight_css = "bold" if style.bold else "normal"
        italic_css = "italic" if style.italic else "normal"
        decor_css = "underline" if style.underline else "none"
        dir_css = (
            "direction: rtl; unicode-bidi: isolate;"
            if eff_dir == "rtl"
            else "direction: ltr;"
        )
        dir_attr = ' dir="rtl"' if eff_dir == "rtl" else ""

        css_rules.append(
            f"body {{ margin: 0; padding: 0; font-family: {font_stack}; "
            f"font-size: {style.font_size}pt; font-weight: {weight_css}; "
            f"font-style: {italic_css}; line-height: {style.line_spacing}; "
            f"color: {style.color}; }}"
        )
        css_rules.append(
            f"p {{ margin: 0; white-space: pre-wrap; text-align: {align_css}; "
            f"text-decoration: {decor_css}; {dir_css} }}"
        )

        escaped_text = html.escape(text, quote=True)
        html_doc = (
            f"<!DOCTYPE html><html><head><meta charset='utf-8'/>"
            f"<style>{''.join(css_rules)}</style></head>"
            f"<body><p{dir_attr}>{escaped_text}</p></body></html>"
        )

        archive = pymupdf.Archive()
        for font_path, font_name in archive_files:
            archive.add(str(font_path), path=font_name)
        page.insert_htmlbox(target_rect, html_doc, archive=archive, overlay=True)

        return RichTextInsertionResult(
            engine="story_htmlbox",
            resolved_family=variant.family_id,
            resolved_variant=variant.variant,
            direction=eff_dir,
            scripts=coverage.detected_scripts,
            fallback_used=coverage.requires_fallback,
            fallback_reason=variant.fallback_reason,
            line_count=max(1, len(text.splitlines())),
        )

    def _insert_direct_lines(
        self,
        page: pymupdf.Page,
        rect: pymupdf.Rect,
        lines_with_para_end: list[tuple[str, bool]],
        *,
        x0: float,
        y0: float,
        box_width: float,
        style: RichTextStyle,
        variant: ResolvedFontVariant,
        coverage: TextScriptCoverage,
    ) -> RichTextInsertionResult:
        if not variant.embedding_permitted:
            raise FontNotFoundError("Selected font is not permitted for PDF embedding.")
        font_obj = pymupdf.Font(fontfile=str(variant.path))
        font_alias = f"dm_{variant.family_id}_{variant.variant}"
        rgb = hex_to_rgb_tuple(style.color)
        line_step = style.font_size * style.line_spacing
        ascender_offset = style.font_size * max(0.75, min(1.0, font_obj.ascender))
        baseline_y = min(rect.y1 - 2.0, y0 + ascender_offset)

        for idx, (line_text, is_para_end) in enumerate(lines_with_para_end):
            ly = baseline_y + idx * line_step
            if ly > rect.y1 - 1.0:
                break

            line_width = font_obj.text_length(line_text, fontsize=style.font_size) if line_text else 0.0
            if style.align == "center":
                lx = max(rect.x0, x0 + (box_width - line_width) / 2.0)
            elif style.align == "right":
                lx = max(rect.x0, x0 + box_width - line_width)
            else:
                lx = x0

            # Manual justification across word gaps for wrapped non-final paragraph lines
            if (
                style.align == "justify"
                and not is_para_end
                and " " in line_text.strip()
                and line_width < box_width
            ):
                words = line_text.split(" ")
                if len(words) > 1:
                    words_width = sum(
                        font_obj.text_length(w, fontsize=style.font_size) for w in words
                    )
                    gap = max(
                        font_obj.text_length(" ", fontsize=style.font_size),
                        (box_width - words_width) / (len(words) - 1),
                    )
                    cursor_x = x0
                    for w in words:
                        page.insert_text(
                            pymupdf.Point(cursor_x, ly),
                            w,
                            fontsize=style.font_size,
                            fontname=font_alias,
                            fontfile=str(variant.path),
                            color=rgb,
                            fill_opacity=style.opacity,
                            overlay=True,
                        )
                        cursor_x += font_obj.text_length(w, fontsize=style.font_size) + gap
                    if style.underline:
                        _draw_underline_stroke(
                            page, x0, x0 + box_width, ly, style.font_size, rgb, style.opacity
                        )
                    continue

            if line_text:
                page.insert_text(
                    pymupdf.Point(lx, ly),
                    line_text,
                    fontsize=style.font_size,
                    fontname=font_alias,
                    fontfile=str(variant.path),
                    color=rgb,
                    fill_opacity=style.opacity,
                    overlay=True,
                )
                if style.underline and line_text.strip():
                    _draw_underline_stroke(
                        page, lx, lx + line_width, ly, style.font_size, rgb, style.opacity
                    )

        return RichTextInsertionResult(
            engine="direct_ttf",
            resolved_family=variant.family_id,
            resolved_variant=variant.variant,
            direction="ltr",
            scripts=coverage.detected_scripts,
            fallback_used=variant.fallback_used,
            fallback_reason=variant.fallback_reason,
            line_count=max(1, len(lines_with_para_end)),
        )

    def insert_text_at_position(
        self,
        page: pymupdf.Page,
        *,
        x: float,
        y: float,
        text: str,
        style: RichTextStyle | None = None,
        strict_glyphs: bool = True,
        allow_fallback: bool = True,
        allow_host_fallbacks: bool = True,
    ) -> RichTextInsertionResult:
        """Insert single- or multi-line formatted text anchored at normalized (x, y)."""
        cfg = style or RichTextStyle()
        normalized, variant, coverage = self._validate_and_analyze(
            text,
            cfg,
            strict_glyphs=strict_glyphs,
            allow_fallback=allow_fallback,
            allow_host_fallbacks=allow_host_fallbacks,
        )

        rect = page.rect
        px = rect.x0 + x * rect.width
        top_y = rect.y0 + y * rect.height

        if coverage.requires_complex_shaping or self._effective_direction(cfg, coverage) == "rtl":
            eff_dir = self._effective_direction(cfg, coverage)
            if eff_dir == "rtl" or cfg.align == "right":
                box = pymupdf.Rect(
                    rect.x0 + 8.0,
                    min(rect.y1 - 12.0, top_y),
                    max(rect.x0 + 48.0, px if px > rect.x0 + 48.0 else rect.x1 - 8.0),
                    rect.y1 - 4.0,
                )
            else:
                box = pymupdf.Rect(
                    min(rect.x1 - 24.0, px),
                    min(rect.y1 - 12.0, top_y),
                    rect.x1 - 4.0,
                    rect.y1 - 4.0,
                )
            return self._insert_with_story_htmlbox(page, box, normalized, cfg, variant, coverage)

        font_obj = pymupdf.Font(fontfile=str(variant.path))
        raw_lines = [(ln, True) for ln in normalized.split("\n")]
        # Point-positioned text measures intrinsic line width or uses remaining page span for alignment
        max_line_w = max(
            (font_obj.text_length(ln, fontsize=cfg.font_size) for ln, _ in raw_lines),
            default=0.0,
        )
        if cfg.align == "center":
            start_x = max(rect.x0, px - max_line_w / 2.0)
            box_w = max_line_w
        elif cfg.align == "right":
            start_x = max(rect.x0, px - max_line_w)
            box_w = max_line_w
        else:
            start_x = px
            box_w = max(max_line_w, rect.x1 - px)

        return self._insert_direct_lines(
            page,
            rect,
            raw_lines,
            x0=start_x,
            y0=top_y,
            box_width=box_w,
            style=cfg,
            variant=variant,
            coverage=coverage,
        )

    def insert_text_at_baseline_pt(
        self,
        page: pymupdf.Page,
        *,
        origin_pt: tuple[float, float],
        box_rect_pt: pymupdf.Rect,
        text: str,
        style: RichTextStyle | None = None,
        rotate_deg: float = 0.0,
        wrap_to_box: bool = False,
        allow_fallback: bool = True,
        allow_host_fallbacks: bool = True,
    ) -> RichTextInsertionResult:
        """Insert replacement text anchored directly at exact baseline origin_pt (pt) and angle."""
        cfg = style or RichTextStyle()
        normalized, variant, coverage = self._validate_and_analyze(
            text,
            cfg,
            strict_glyphs=True,
            allow_fallback=allow_fallback,
            allow_host_fallbacks=allow_host_fallbacks,
        )

        if coverage.requires_complex_shaping or self._effective_direction(cfg, coverage) == "rtl":
            return self._insert_with_story_htmlbox(
                page, box_rect_pt, normalized, cfg, variant, coverage
            )

        if not variant.embedding_permitted:
            raise FontNotFoundError("Selected font is not permitted for PDF embedding.")

        font_obj = pymupdf.Font(fontfile=str(variant.path))
        font_alias = f"dm_{variant.family_id}_{variant.variant}"
        rgb = hex_to_rgb_tuple(cfg.color)
        line_step = cfg.font_size * cfg.line_spacing
        ox, oy = origin_pt

        if wrap_to_box and box_rect_pt.width > 4.0:
            lines_meta = _wrap_text_to_width(
                normalized, font_obj, cfg.font_size, box_rect_pt.width
            )
        else:
            lines_meta = [(ln, True) for ln in normalized.split("\n")]

        norm_angle = rotate_deg % 360.0
        nearest_ortho = round(norm_angle / 90.0) * 90 % 360
        is_ortho = abs((norm_angle - nearest_ortho + 180.0) % 360.0 - 180.0) < 0.75

        for idx, (line_text, _) in enumerate(lines_meta):
            if not line_text:
                continue
            line_w = font_obj.text_length(line_text, fontsize=cfg.font_size)
            if is_ortho and nearest_ortho == 0:
                if cfg.align == "center" and box_rect_pt.width > 0:
                    lx = max(page.rect.x0, box_rect_pt.x0 + (box_rect_pt.width - line_w) / 2.0)
                elif cfg.align == "right" and box_rect_pt.width > 0:
                    lx = max(page.rect.x0, box_rect_pt.x1 - line_w)
                else:
                    lx = ox
                ly = oy + idx * line_step
                page.insert_text(
                    pymupdf.Point(lx, ly),
                    line_text,
                    fontsize=cfg.font_size,
                    fontname=font_alias,
                    fontfile=str(variant.path),
                    color=rgb,
                    fill_opacity=cfg.opacity,
                    overlay=True,
                )
                if cfg.underline and line_text.strip():
                    _draw_underline_stroke(
                        page, lx, lx + line_w, ly, cfg.font_size, rgb, cfg.opacity
                    )
            elif is_ortho:
                # 90, 180, 270 deg rotated inline text progression along perpendicular axis
                if nearest_ortho == 90:
                    anchor = pymupdf.Point(ox + idx * line_step, oy)
                elif nearest_ortho == 180:
                    anchor = pymupdf.Point(ox, oy - idx * line_step)
                else:  # 270
                    anchor = pymupdf.Point(ox - idx * line_step, oy)
                page.insert_text(
                    anchor,
                    line_text,
                    fontsize=cfg.font_size,
                    fontname=font_alias,
                    fontfile=str(variant.path),
                    color=rgb,
                    fill_opacity=cfg.opacity,
                    rotate=nearest_ortho,
                    overlay=True,
                )
            else:
                anchor = pymupdf.Point(ox, oy + idx * line_step)
                page.insert_text(
                    anchor,
                    line_text,
                    fontsize=cfg.font_size,
                    fontname=font_alias,
                    fontfile=str(variant.path),
                    color=rgb,
                    fill_opacity=cfg.opacity,
                    morph=(anchor, pymupdf.Matrix(-norm_angle)),
                    overlay=True,
                )

        return RichTextInsertionResult(
            engine="direct_ttf",
            resolved_family=variant.family_id,
            resolved_variant=variant.variant,
            direction="ltr",
            scripts=coverage.detected_scripts,
            fallback_used=variant.fallback_used,
            fallback_reason=variant.fallback_reason,
            line_count=max(1, len(lines_meta)),
        )

    def insert_textbox(
        self,
        page: pymupdf.Page,
        *,
        x: float,
        y: float,
        width: float,
        height: float,
        text: str,
        style: RichTextStyle | None = None,
        strict_glyphs: bool = True,
        allow_fallback: bool = True,
        allow_host_fallbacks: bool = True,
    ) -> RichTextInsertionResult:
        """Insert wrapped formatted text constrained inside normalized box coordinates."""
        cfg = style or RichTextStyle()
        normalized, variant, coverage = self._validate_and_analyze(
            text,
            cfg,
            strict_glyphs=strict_glyphs,
            allow_fallback=allow_fallback,
            allow_host_fallbacks=allow_host_fallbacks,
        )

        rect = page.rect
        target_rect = _norm_to_pdf_rect(rect, x, y, width, height)

        if coverage.requires_complex_shaping or self._effective_direction(cfg, coverage) == "rtl":
            return self._insert_with_story_htmlbox(
                page, target_rect, normalized, cfg, variant, coverage
            )

        font_obj = pymupdf.Font(fontfile=str(variant.path))
        wrapped = _wrap_text_to_width(normalized, font_obj, cfg.font_size, target_rect.width)
        return self._insert_direct_lines(
            page,
            target_rect,
            wrapped,
            x0=target_rect.x0,
            y0=target_rect.y0,
            box_width=target_rect.width,
            style=cfg,
            variant=variant,
            coverage=coverage,
        )
