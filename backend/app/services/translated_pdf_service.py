"""Multilingual translated & bilingual PDF generation service (Phase 13 Task 3)."""

from dataclasses import dataclass
from datetime import datetime, timezone
import html
import io
import logging
from pathlib import Path
import re
import uuid

from fastapi import HTTPException, status
import pymupdf
from pypdf import PdfReader
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.ai_translation import (
    GenerateTranslatedPdfRequest,
    GenerateTranslatedPdfResponse,
    TextDirection,
    TranslatedPageItem,
    TranslationPdfFontSize,
    TranslationPdfLayout,
    TranslationPdfPageSize,
)
from app.schemas.document import DocumentResponse
from app.services.ai_translation_service import (
    _analyze_unicode_scripts,
    _inspect_unicode_and_direction,
    normalize_multilingual_text,
)
from app.services.ai_translation_history_service import AiTranslationHistoryService
from app.services.pdf_organization_service import derive_output_name, sanitize_output_filename
from app.services.storage_service import LocalDocumentStorage

logger = logging.getLogger(__name__)

PAGE_RECTS: dict[TranslationPdfPageSize, pymupdf.Rect] = {
    "a4": pymupdf.Rect(0, 0, 595, 842),
    "letter": pymupdf.Rect(0, 0, 612, 792),
}

FONT_PT_SIZES: dict[TranslationPdfFontSize, float] = {
    "compact": 9.5,
    "standard": 10.5,
    "large": 12.0,
}

HEADING_LINE_RE = re.compile(r"^(#{1,3})\s+(.+)$")
BULLET_LINE_RE = re.compile(r"^(?:[-*•]|(?:\d{1,3}[.)]))\s+(.+)$")
TABLE_ROW_RE = re.compile(r"^\|(.+)\|$")
TABLE_DIVIDER_RE = re.compile(r"^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$")

FONT_DIR_CANDIDATES: tuple[Path, ...] = (
    Path(r"C:\Windows\Fonts"),
    Path("/usr/share/fonts"),
    Path("/usr/local/share/fonts"),
    Path("/System/Library/Fonts"),
    Path("/Library/Fonts"),
    Path.home() / ".local" / "share" / "fonts",
)

FONT_CANDIDATES: dict[str, tuple[str, ...]] = {
    "latin_regular": (
        "arial.ttf",
        "segoeui.ttf",
        "NotoSans-Regular.ttf",
        "LiberationSans-Regular.ttf",
        "DejaVuSans.ttf",
    ),
    "latin_bold": (
        "arialbd.ttf",
        "segoeuib.ttf",
        "NotoSans-Bold.ttf",
        "LiberationSans-Bold.ttf",
        "DejaVuSans-Bold.ttf",
    ),
    "arabic": (
        "tahoma.ttf",
        "arial.ttf",
        "segoeui.ttf",
        "NotoSansArabic-Regular.ttf",
        "NotoNaskhArabic-Regular.ttf",
        "DejaVuSans.ttf",
    ),
    "devanagari": (
        "Nirmala.ttc",
        "mangal.ttf",
        "NotoSansDevanagari-Regular.ttf",
        "Lohit-Devanagari.ttf",
    ),
    "tamil": (
        "Nirmala.ttc",
        "latha.ttf",
        "NotoSansTamil-Regular.ttf",
        "Lohit-Tamil.ttf",
    ),
}


@dataclass(frozen=True)
class ResolvedFontEntry:
    role: str
    filename: str
    directory: Path


@dataclass(frozen=True)
class ResolvedFontCatalog:
    entries: dict[str, ResolvedFontEntry]
    directories: tuple[Path, ...]


def _discover_host_fonts() -> ResolvedFontCatalog:
    """Locate available system Unicode TTF/TTC fonts safely without downloading files."""
    existing_dirs = [path for path in FONT_DIR_CANDIDATES if path.is_dir()]
    file_index: dict[str, tuple[str, Path]] = {}

    for directory in existing_dirs:
        try:
            for item in directory.rglob("*"):
                if item.is_file() and item.suffix.lower() in {".ttf", ".ttc", ".otf"}:
                    lowered = item.name.lower()
                    if lowered not in file_index:
                        file_index[lowered] = (item.name, item.parent)
        except OSError:
            continue

    resolved: dict[str, ResolvedFontEntry] = {}
    used_dirs: list[Path] = []
    for role, candidates in FONT_CANDIDATES.items():
        for cand in candidates:
            hit = file_index.get(cand.lower())
            if hit is not None:
                actual_name, parent_dir = hit
                resolved[role] = ResolvedFontEntry(
                    role=role,
                    filename=actual_name,
                    directory=parent_dir,
                )
                if parent_dir not in used_dirs:
                    used_dirs.append(parent_dir)
                break

    return ResolvedFontCatalog(entries=resolved, directories=tuple(used_dirs))


def _escape(text: str) -> str:
    return html.escape(str(text or ""), quote=True)


def _format_structured_text_html(
    raw_text: str,
    *,
    direction: TextDirection,
    target_script_family: str,
) -> str:
    """Convert normalized plain/markdown-like page text into safe structured Story HTML."""
    cleaned = normalize_multilingual_text(raw_text)
    if not cleaned:
        return '<p class="muted"><i>No extractable text on this page.</i></p>'

    dir_cls = (
        "dir-rtl"
        if direction == "rtl"
        else ("dir-mixed" if direction == "mixed" and target_script_family == "arabic" else "")
    )
    lang_cls = (
        "font-indic"
        if target_script_family in {"devanagari", "tamil"}
        else ("font-arabic" if target_script_family == "arabic" else "")
    )
    extra_cls = " ".join(c for c in (dir_cls, lang_cls) if c)
    cls_attr = f' class="{extra_cls}"' if extra_cls else ""
    dir_attr = ' dir="rtl"' if direction == "rtl" else ""

    lines = cleaned.splitlines()
    html_blocks: list[str] = []
    idx = 0
    total_lines = len(lines)

    while idx < total_lines:
        line = lines[idx].strip()
        if not line:
            idx += 1
            continue

        # Pipe-delimited table block
        if TABLE_ROW_RE.match(line) and idx + 1 < total_lines and (
            TABLE_ROW_RE.match(lines[idx + 1].strip())
            or TABLE_DIVIDER_RE.match(lines[idx + 1].strip())
        ):
            table_rows: list[list[str]] = []
            has_header = False
            while idx < total_lines and (
                TABLE_ROW_RE.match(lines[idx].strip()) or TABLE_DIVIDER_RE.match(lines[idx].strip())
            ):
                row_line = lines[idx].strip()
                if TABLE_DIVIDER_RE.match(row_line):
                    if len(table_rows) == 1:
                        has_header = True
                    idx += 1
                    continue
                cells = [c.strip() for c in row_line.strip("|").split("|")]
                table_rows.append(cells)
                idx += 1

            if table_rows:
                t_html = [f'<table class="content-table"{dir_attr}>']
                for r_idx, row in enumerate(table_rows):
                    tag = "th" if (has_header and r_idx == 0) else "td"
                    t_html.append(
                        "<tr>" + "".join(f"<{tag}{cls_attr}>{_escape(cell)}</{tag}>" for cell in row) + "</tr>"
                    )
                t_html.append("</table>")
                html_blocks.append("".join(t_html))
                continue

        # Markdown-style heading line
        h_match = HEADING_LINE_RE.match(line)
        if h_match:
            level = min(4, len(h_match.group(1)) + 1)
            html_blocks.append(f"<h{level}{cls_attr}{dir_attr}>{_escape(h_match.group(2).strip())}</h{level}>")
            idx += 1
            continue

        # Bullet / numbered list group
        if BULLET_LINE_RE.match(line):
            items_html: list[str] = []
            while idx < total_lines:
                curr = lines[idx].strip()
                b_match = BULLET_LINE_RE.match(curr)
                if not b_match:
                    break
                items_html.append(f"<li{cls_attr}{dir_attr}>{_escape(b_match.group(1).strip())}</li>")
                idx += 1
            html_blocks.append(f"<ul{dir_attr}>" + "".join(items_html) + "</ul>")
            continue

        # Paragraph accumulation until blank line, heading, list, or table
        para_lines: list[str] = []
        while idx < total_lines:
            curr = lines[idx].strip()
            if (
                not curr
                or HEADING_LINE_RE.match(curr)
                or BULLET_LINE_RE.match(curr)
                or TABLE_ROW_RE.match(curr)
            ):
                break
            para_lines.append(_escape(curr))
            idx += 1
        if para_lines:
            html_blocks.append(f"<p{cls_attr}{dir_attr}>" + "<br/>".join(para_lines) + "</p>")

    return "".join(html_blocks)


class TranslatedPdfService:
    """Renders translated/bilingual PDFs with Unicode fonts and persists via existing storage."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.doc_repo = DocumentRepository(db)
        self.storage = LocalDocumentStorage()

    def _validate_source_document(
        self,
        payload: GenerateTranslatedPdfRequest,
        current_user: User,
    ) -> tuple[object, int]:
        source_doc = self.doc_repo.get_by_id_for_user(
            payload.translation.document_id, current_user.id
        )
        if source_doc is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Source PDF document not found.",
            )
        if source_doc.mime_type and source_doc.mime_type != "application/pdf":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Translated PDF generation only supports PDF source documents.",
            )

        source_path = self.storage.resolve_existing_file(source_doc.storage_path)
        if source_path is None or not source_path.is_file():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Source PDF file is unavailable on storage.",
            )

        try:
            with pymupdf.open(str(source_path)) as fitz_doc:
                if fitz_doc.needs_pass:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Encrypted source PDFs cannot be processed.",
                    )
                actual_pages = len(fitz_doc)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Source PDF validation failed during export doc=%s (%s)",
                source_doc.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

        for item in payload.translation.pages:
            if item.page_number > actual_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Translation payload references Page {item.page_number}, "
                        f"which exceeds source PDF page count ({actual_pages})."
                    ),
                )

        return source_doc, actual_pages

    def _validate_font_support_for_payload(
        self,
        *,
        payload: GenerateTranslatedPdfRequest,
        catalog: ResolvedFontCatalog,
    ) -> list[str]:
        """Verify host fonts can shape Arabic/Devanagari/Tamil cleanly before building PDF."""
        combined_texts: list[str] = []
        for page in payload.translation.pages:
            combined_texts.append(page.translated_text)
            if payload.output_format == "bilingual":
                combined_texts.append(page.original_text)
        merged = "\n".join(combined_texts)
        scripts = _analyze_unicode_scripts(merged)

        if scripts.get("Arabic", 0) > 0 and "arabic" not in catalog.entries:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Cannot render Arabic RTL text into PDF because no Arabic-capable TrueType font "
                    "(e.g., Tahoma, Arial, or Noto Sans Arabic) was found on this host."
                ),
            )
        if scripts.get("Devanagari", 0) > 0 and "devanagari" not in catalog.entries:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Cannot render Devanagari (Hindi) text into PDF because no Devanagari TrueType font "
                    "(e.g., Nirmala UI, Mangal, or Noto Sans Devanagari) was found on this host."
                ),
            )
        if scripts.get("Tamil", 0) > 0 and "tamil" not in catalog.entries:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Cannot render Tamil text into PDF because no Tamil TrueType font "
                    "(e.g., Nirmala UI, Latha, or Noto Sans Tamil) was found on this host."
                ),
            )

        notes: list[str] = []
        if payload.translation.metadata.ocr_pages_count > 0:
            notes.append(
                "Scanned source pages are rendered as clean reconstructed text preserving page references; "
                "exact scanned pixel layout is not reproduced."
            )
        return notes

    def _build_css(
        self,
        *,
        catalog: ResolvedFontCatalog,
        base_pt: float,
    ) -> str:
        rules: list[str] = []
        base_families: list[str] = []

        if "latin_regular" in catalog.entries:
            reg = catalog.entries["latin_regular"].filename
            rules.append(f"@font-face {{ font-family: 'DocBase'; src: url('{reg}'); }}")
            base_families.append("'DocBase'")
        if "latin_bold" in catalog.entries:
            bold = catalog.entries["latin_bold"].filename
            rules.append(
                f"@font-face {{ font-family: 'DocBase'; font-weight: bold; src: url('{bold}'); }}"
            )
        if "arabic" in catalog.entries:
            ar_font = catalog.entries["arabic"].filename
            rules.append(f"@font-face {{ font-family: 'DocArabic'; src: url('{ar_font}'); }}")
        if "devanagari" in catalog.entries:
            dev_font = catalog.entries["devanagari"].filename
            rules.append(f"@font-face {{ font-family: 'DocIndic'; src: url('{dev_font}'); }}")
        elif "tamil" in catalog.entries:
            tam_font = catalog.entries["tamil"].filename
            rules.append(f"@font-face {{ font-family: 'DocIndic'; src: url('{tam_font}'); }}")

        fallback_stack = ", ".join(base_families + ["sans-serif"])
        ar_stack = "'DocArabic', " + fallback_stack if "arabic" in catalog.entries else fallback_stack
        indic_stack = (
            "'DocIndic', " + fallback_stack
            if ("devanagari" in catalog.entries or "tamil" in catalog.entries)
            else fallback_stack
        )

        rules.extend(
            [
                f"body {{ font-family: {fallback_stack}; font-size: {base_pt}pt; line-height: 1.48; color: #0f172a; }}",
                f".font-arabic {{ font-family: {ar_stack}; }}",
                f".font-indic {{ font-family: {indic_stack}; }}",
                ".dir-rtl { direction: rtl; text-align: right; unicode-bidi: isolate; }",
                ".dir-mixed { direction: rtl; text-align: right; unicode-bidi: plaintext; }",
                "h1 { font-size: 16pt; color: #0f172a; margin-top: 0; margin-bottom: 6pt; }",
                "h2 { font-size: 13pt; color: #1e293b; margin-top: 10pt; margin-bottom: 4pt; }",
                "h3, h4 { font-size: 11.5pt; color: #334155; margin-top: 8pt; margin-bottom: 3pt; }",
                "p { margin-top: 0; margin-bottom: 6pt; }",
                "ul { margin-top: 2pt; margin-bottom: 7pt; padding-left: 16pt; }",
                "li { margin-bottom: 2.5pt; }",
                ".muted { color: #64748b; font-size: 9pt; }",
                ".doc-header { background: #f8fafc; border: 1px solid #cbd5e1; padding: 10pt; margin-bottom: 14pt; }",
                ".meta-table { width: 100%; border-collapse: collapse; font-size: 9pt; margin-top: 4pt; }",
                ".meta-table td { padding: 2pt 6pt; vertical-align: top; color: #334155; }",
                ".warn-box { background: #fffbeb; border: 1px solid #fde68a; padding: 8pt; margin-bottom: 12pt; font-size: 9pt; color: #92400e; }",
                ".page-banner { background: #eef2ff; border-left: 3px solid #4f46e5; padding: 4pt 8pt; font-size: 9.5pt; font-weight: bold; color: #312e81; margin-top: 10pt; margin-bottom: 8pt; }",
                ".bilingual-label { font-size: 8.5pt; font-weight: bold; color: #475569; text-transform: uppercase; margin-top: 6pt; margin-bottom: 4pt; }",
                ".orig-box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 8pt; margin-bottom: 8pt; }",
                ".trans-box { background: #ffffff; border: 1px solid #c7d2fe; padding: 8pt; margin-bottom: 12pt; }",
                "table.content-table { width: 100%; border-collapse: collapse; margin-top: 5pt; margin-bottom: 9pt; font-size: 9pt; }",
                "table.content-table th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 4pt 6pt; text-align: left; }",
                "table.content-table td { border: 1px solid #e2e8f0; padding: 4pt 6pt; vertical-align: top; }",
            ]
        )
        return "\n".join(rules)

    def _build_html(
        self,
        *,
        payload: GenerateTranslatedPdfRequest,
        source_label: str,
        generated_at_iso: str,
        css: str,
    ) -> str:
        tr = payload.translation
        ordered_pages: list[TranslatedPageItem] = sorted(tr.pages, key=lambda p: p.page_number)
        page_range_summary = ", ".join(str(p.page_number) for p in ordered_pages)
        mode_title = (
            "Bilingual Translated Document"
            if payload.output_format == "bilingual"
            else "Translated Document"
        )

        parts: list[str] = [
            f"<!DOCTYPE html><html><head><meta charset='utf-8'/><style>{css}</style></head><body>",
            "<div class='doc-header'>",
            f"<h1>{_escape(tr.document_filename)} — {_escape(mode_title)}</h1>",
            "<table class='meta-table'>",
            f"<tr><td><b>Source Language:</b> {_escape(source_label)}</td>"
            f"<td><b>Target Language:</b> {_escape(tr.target_language.english_name)} ({_escape(tr.target_language.native_name)})</td></tr>",
            f"<tr><td><b>Translation Date:</b> {_escape(generated_at_iso)}</td>"
            f"<td><b>Source Pages Included:</b> {_escape(page_range_summary)} (of {tr.total_document_pages})</td></tr>",
            f"<tr><td><b>Tone:</b> {_escape(tr.tone.title())}</td>"
            f"<td><b>Completeness:</b> {_escape(tr.completeness_status.upper())}</td></tr>",
            "</table>",
            "</div>",
        ]

        if payload.include_warnings_summary and (
            tr.completeness_warnings or tr.metadata.ocr_pages_count > 0
        ):
            notice_items: list[str] = []
            if tr.metadata.ocr_pages_count > 0:
                notice_items.append(
                    f"{tr.metadata.ocr_pages_count} page(s) extracted via OCR; text is cleanly reconstructed with original page references."
                )
            notice_items.extend(tr.completeness_warnings[:8])
            parts.append("<div class='warn-box'><b>Translation Notes & Warnings:</b><ul>")
            for note in notice_items:
                parts.append(f"<li>{_escape(note)}</li>")
            parts.append("</ul></div>")

        target_family = tr.target_language.script_family
        source_family = (
            tr.source_language.detected_primary_language.script_family
            if tr.source_language.detected_primary_language is not None
            else "latin"
        )

        for idx, page in enumerate(ordered_pages):
            page_break_style = " style='page-break-before: always;'" if idx > 0 else ""
            src_badge = "OCR" if page.extraction_source == "ocr" else (
                "Blank" if page.extraction_source == "empty" else "Digital"
            )
            if payload.include_page_references:
                parts.append(
                    f"<div class='page-banner'{page_break_style}>"
                    f"Original Page {page.page_number} ({_escape(src_badge)} Source)"
                    "</div>"
                )
            elif idx > 0:
                parts.append("<div style='page-break-before: always;'></div>")

            if payload.output_format == "bilingual":
                src_dir = page.source_direction
                orig_html = _format_structured_text_html(
                    page.original_text,
                    direction=src_dir,
                    target_script_family=source_family,
                )
                trans_dir = page.target_direction or tr.target_language.direction
                trans_html = _format_structured_text_html(
                    page.translated_text,
                    direction=trans_dir,
                    target_script_family=target_family,
                )
                parts.append(
                    f"<div class='bilingual-label'>Original Text — Page {page.page_number}</div>"
                    f"<div class='orig-box'>{orig_html}</div>"
                    f"<div class='bilingual-label'>Translated Text ({_escape(tr.target_language.english_name)})</div>"
                    f"<div class='trans-box'>{trans_html}</div>"
                )
            else:
                trans_dir = page.target_direction or tr.target_language.direction
                trans_html = _format_structured_text_html(
                    page.translated_text,
                    direction=trans_dir,
                    target_script_family=target_family,
                )
                parts.append(f"<div>{trans_html}</div>")

        parts.append("</body></html>")
        return "".join(parts)

    def _render_pdf_bytes(
        self,
        *,
        html_source: str,
        catalog: ResolvedFontCatalog,
        page_size: TranslationPdfPageSize,
        source_filename: str,
    ) -> tuple[bytes, int, list[str]]:
        mediabox = PAGE_RECTS[page_size]
        content_rect = pymupdf.Rect(46, 52, mediabox.width - 46, mediabox.height - 56)

        archive = (
            pymupdf.Archive([str(d) for d in catalog.directories])
            if catalog.directories
            else None
        )

        raw_buf = io.BytesIO()
        writer = pymupdf.DocumentWriter(raw_buf)
        story = pymupdf.Story(html=html_source, archive=archive) if archive else pymupdf.Story(html=html_source)

        more = 1
        max_guard_pages = 200
        rendered_pages = 0
        while more and rendered_pages < max_guard_pages:
            device = writer.begin_page(mediabox)
            more, _ = story.place(content_rect)
            story.draw(device, content_rect)
            writer.end_page()
            rendered_pages += 1
        writer.close()

        raw_bytes = raw_buf.getvalue()
        if not raw_bytes or rendered_pages <= 0:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Translated PDF renderer produced an empty document.",
            )

        fonts_used: set[str] = set()
        stamped_doc = pymupdf.open("pdf", raw_bytes)
        try:
            total_pages = len(stamped_doc)
            if total_pages <= 0:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Translated PDF contains no readable pages.",
                )
            safe_header_title = re.sub(r"[^\x20-\x7e]", "_", source_filename)[:48]
            for page_idx, page in enumerate(stamped_doc, start=1):
                for font_tuple in page.get_fonts():
                    if len(font_tuple) >= 4 and font_tuple[3]:
                        fonts_used.add(str(font_tuple[3]))
                header_rect = pymupdf.Rect(46, 24, mediabox.width - 46, 42)
                footer_rect = pymupdf.Rect(46, mediabox.height - 40, mediabox.width - 46, mediabox.height - 18)
                page.insert_textbox(
                    header_rect,
                    f"DocuMate AI - {safe_header_title}",
                    fontsize=8,
                    fontname="helv",
                    color=(0.42, 0.48, 0.56),
                    align=pymupdf.TEXT_ALIGN_LEFT,
                )
                page.insert_textbox(
                    footer_rect,
                    f"Page {page_idx} of {total_pages}",
                    fontsize=8,
                    fontname="helv",
                    color=(0.42, 0.48, 0.56),
                    align=pymupdf.TEXT_ALIGN_CENTER,
                )
            final_bytes = stamped_doc.tobytes(garbage=3, deflate=True)
        finally:
            stamped_doc.close()

        # Validate readability independently via pypdf
        reader = PdfReader(io.BytesIO(final_bytes))
        if len(reader.pages) <= 0:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Generated translated PDF failed structural validation.",
            )

        return final_bytes, len(reader.pages), sorted(fonts_used)

    def generate_translated_pdf(
        self,
        payload: GenerateTranslatedPdfRequest,
        current_user: User,
    ) -> GenerateTranslatedPdfResponse:
        """Render, validate, and store a translated/bilingual PDF belonging to current_user."""
        source_doc, _ = self._validate_source_document(payload, current_user)
        history_svc = AiTranslationHistoryService(self.db)
        tr = payload.translation
        source_label = (
            tr.source_language.detected_primary_language.english_name
            if tr.source_language.detected_primary_language is not None
            else (
                "Mixed / Ambiguous"
                if tr.source_language.is_mixed_language or tr.source_language.ambiguous
                else "Auto-detected"
            )
        )
        src_code = (
            tr.source_language.detected_primary_language.code
            if tr.source_language.detected_primary_language is not None
            else None
        )
        settings_snapshot = {
            "output_format": payload.output_format,
            "page_size": payload.page_size,
            "font_size": payload.font_size,
            "output_filename": payload.output_filename,
        }

        try:
            catalog = _discover_host_fonts()
            layout_notes = self._validate_font_support_for_payload(payload=payload, catalog=catalog)

            target_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", tr.target_language.code.lower()).strip("_") or "translated"
            suffix = (
                f"bilingual_{target_slug}"
                if payload.output_format == "bilingual"
                else f"translated_{target_slug}"
            )
            default_name = derive_output_name(source_doc.original_filename, suffix)
            safe_filename = sanitize_output_filename(payload.output_filename, default_name)

            generated_at_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
            css = self._build_css(catalog=catalog, base_pt=FONT_PT_SIZES[payload.font_size])
            html_source = self._build_html(
                payload=payload,
                source_label=source_label,
                generated_at_iso=generated_at_iso,
                css=css,
            )

            pdf_bytes, generated_pages_count, fonts_used = self._render_pdf_bytes(
                html_source=html_source,
                catalog=catalog,
                page_size=payload.page_size,
                source_filename=source_doc.original_filename,
            )
        except HTTPException as exc:
            history_svc.record_operation(
                user_id=current_user.id,
                operation_type="translated_pdf",
                status_value="failed",
                document_id=source_doc.id,
                source_filename=source_doc.original_filename,
                source_language=src_code,
                target_language=tr.target_language.code,
                settings_payload=settings_snapshot,
                error_message=str(exc.detail),
            )
            raise

        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=pdf_bytes,
        )

        try:
            saved_doc = self.doc_repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=safe_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(pdf_bytes),
                mime_type="application/pdf",
                page_count=generated_pages_count,
                is_generated=True,
                source_tool="ai_translation",
            )
        except SQLAlchemyError as exc:
            self.storage.delete_file(relative_path)
            self.db.rollback()
            logger.error(
                "Database error saving translated PDF for user_id=%s (%s)",
                current_user.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save generated translated PDF metadata.",
            ) from exc

        logger.info(
            "Generated translated PDF new_doc_id=%s source_doc_id=%s format=%s pages=%d",
            saved_doc.id,
            source_doc.id,
            payload.output_format,
            generated_pages_count,
        )

        ordered_source_pages = sorted(p.page_number for p in tr.pages)
        response = GenerateTranslatedPdfResponse(
            document=DocumentResponse.model_validate(saved_doc),
            source_document_id=source_doc.id,
            source_filename=source_doc.original_filename,
            output_format=payload.output_format,
            page_size=payload.page_size,
            source_language_label=source_label,
            target_language=tr.target_language,
            generated_pages_count=generated_pages_count,
            source_pages_included=ordered_source_pages,
            download_url=f"/api/v1/documents/{saved_doc.id}/download",
            fonts_used=fonts_used,
            layout_notes=layout_notes,
        )
        history_svc.record_operation(
            user_id=current_user.id,
            operation_type="translated_pdf",
            status_value="completed",
            document_id=source_doc.id,
            translated_document_id=saved_doc.id,
            source_filename=source_doc.original_filename,
            source_language=src_code,
            target_language=tr.target_language.code,
            model_used=tr.model_used,
            settings_payload=settings_snapshot,
            result_payload=response.model_dump(mode="json"),
        )
        return response
