"""Searchable Unicode/RTL PDF report renderer using FontRegistryService and PyMuPDF Story."""

from dataclasses import dataclass
import html
import io
import logging
from pathlib import Path
import re
import unicodedata

from fastapi import HTTPException, status
import pymupdf
from pypdf import PdfReader

from app.core.config import settings
from app.schemas.ai_report_generation import (
    FontSizeOption,
    GeneratedReportContent,
    PageSizeOption,
    ReportCitationReference,
    ReportTemplateId,
)
from app.services.font_registry_service import (
    FontNotFoundError,
    FontRegistryError,
    FontRegistryService,
    UnsupportedCharactersError,
    detect_text_direction,
    get_font_registry,
)

logger = logging.getLogger(__name__)

PAGE_RECTS: dict[PageSizeOption, pymupdf.Rect] = {
    "a4": pymupdf.Rect(0, 0, 595, 842),
    "letter": pymupdf.Rect(0, 0, 612, 792),
}

FONT_BASE_PT: dict[FontSizeOption, float] = {
    "compact": 9.5,
    "standard": 10.5,
    "large": 11.5,
}


@dataclass(frozen=True)
class ReportTemplateTheme:
    """Declarative visual theme decoupling presentation from report content."""

    template_id: ReportTemplateId
    display_name: str
    accent_hex: str
    accent_soft_hex: str
    heading_hex: str
    table_header_bg: str
    table_header_fg: str
    border_hex: str
    default_font_family: str


REPORT_TEMPLATES: dict[ReportTemplateId, ReportTemplateTheme] = {
    "executive": ReportTemplateTheme(
        template_id="executive",
        display_name="Executive Brief",
        accent_hex="#1e3a8a",
        accent_soft_hex="#eff6ff",
        heading_hex="#0f172a",
        table_header_bg="#1e3a8a",
        table_header_fg="#ffffff",
        border_hex="#bfdbfe",
        default_font_family="liberation_sans",
    ),
    "comprehensive_research": ReportTemplateTheme(
        template_id="comprehensive_research",
        display_name="Comprehensive Research Report",
        accent_hex="#312e81",
        accent_soft_hex="#eef2ff",
        heading_hex="#1e1b4b",
        table_header_bg="#312e81",
        table_header_fg="#ffffff",
        border_hex="#c7d2fe",
        default_font_family="liberation_sans",
    ),
    "comparison": ReportTemplateTheme(
        template_id="comparison",
        display_name="Comparative Analysis",
        accent_hex="#0f766e",
        accent_soft_hex="#f0fdfa",
        heading_hex="#134e4a",
        table_header_bg="#0f766e",
        table_header_fg="#ffffff",
        border_hex="#99f6e4",
        default_font_family="liberation_sans",
    ),
    "technical": ReportTemplateTheme(
        template_id="technical",
        display_name="Technical Report",
        accent_hex="#0e7490",
        accent_soft_hex="#ecfeff",
        heading_hex="#0f172a",
        table_header_bg="#164e63",
        table_header_fg="#ffffff",
        border_hex="#a5f3fc",
        default_font_family="liberation_sans",
    ),
    "academic": ReportTemplateTheme(
        template_id="academic",
        display_name="Academic Research Paper",
        accent_hex="#7f1d1d",
        accent_soft_hex="#fef2f2",
        heading_hex="#1e293b",
        table_header_bg="#7f1d1d",
        table_header_fg="#ffffff",
        border_hex="#fecaca",
        default_font_family="liberation_serif",
    ),
}


@dataclass(frozen=True)
class RenderedReportPdf:
    """Validated rendered PDF output with typography and directionality telemetry."""

    pdf_bytes: bytes
    page_count: int
    fonts_used: list[str]
    text_direction: str
    warnings: list[str]


def _nfc(text: str | None) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", str(text))
    return unicodedata.normalize("NFC", cleaned).strip()


def _esc(text: str | None) -> str:
    return html.escape(_nfc(text), quote=True)


def _dir_attrs(text: str) -> str:
    d = detect_text_direction(_nfc(text))
    if d == "rtl":
        return ' dir="rtl" class="rtl-block"'
    if d == "mixed":
        return ' dir="auto"'
    return ""


class ReportPdfRenderer:
    """Renders structured, citation-linked research reports into searchable PDFs."""

    def __init__(self, font_registry: FontRegistryService | None = None) -> None:
        self.registry = font_registry or get_font_registry()

    def _collect_all_text(
        self,
        *,
        content: GeneratedReportContent,
        citations: list[ReportCitationReference],
        source_filenames: list[str],
        audience: str,
    ) -> str:
        chunks: list[str] = [
            content.title,
            content.subtitle or "",
            audience,
            content.executive_summary,
            content.introduction,
            content.conclusion,
            *content.key_findings,
            *content.recommendations,
            *content.limitations,
            *source_filenames,
        ]
        for sec in content.sections:
            chunks.append(sec.title)
            if sec.summary:
                chunks.append(sec.summary)
            chunks.extend(sec.paragraphs)
            chunks.extend(sec.bullets)
            chunks.extend(sec.numbered_items)
            for sub in sec.subsections:
                chunks.append(sub.heading)
                chunks.extend(sub.paragraphs)
                chunks.extend(sub.bullets)
                chunks.extend(sub.numbered_items)
            for tbl in sec.tables:
                if tbl.caption:
                    chunks.append(tbl.caption)
                chunks.extend(tbl.headers)
                for row in tbl.rows:
                    chunks.extend(row)
        for c in citations:
            chunks.append(c.document_filename)
            if c.excerpt:
                chunks.append(c.excerpt)
        return "\n".join(part for part in chunks if part)

    def _build_css_and_archive(
        self,
        *,
        theme: ReportTemplateTheme,
        font_family: str,
        font_size_opt: FontSizeOption,
        allow_fallback: bool,
        full_text: str,
    ) -> tuple[str, pymupdf.Archive, str, Path, list[str]]:
        warnings: list[str] = []
        try:
            primary_variant = self.registry.resolve_variant(
                font_family,
                allow_fallback=allow_fallback,
            )
            coverage = self.registry.inspect_text_coverage(
                full_text,
                font_family=primary_variant.family_id,
                allow_fallback=allow_fallback,
                allow_host_fallbacks=True,
            )
        except FontNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except FontRegistryError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc

        if primary_variant.fallback_reason:
            warnings.append(primary_variant.fallback_reason)

        if not coverage.all_chars_supported:
            if not allow_fallback:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "Requested font does not support all characters present in the report, "
                        "and font fallback is disabled."
                    ),
                )
            warnings.append(
                f"Some uncommon glyphs ({len(coverage.unsupported_chars)} unique) may use substitute spacing."
            )

        archive_files: list[tuple[Path, str]] = self.registry.get_bundled_archive_files()
        if not archive_files:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No verified embedding-permitted PDF fonts are available on the server.",
            )

        archived_names: set[str] = {name for _, name in archive_files}
        fam_entry, _, _ = self.registry.resolve_font_family(
            primary_variant.family_id, allow_fallback=True
        )

        font_rules: list[str] = []
        primary_css = "ReportPrimary"
        for v_key, css_w, css_s in (
            ("regular", "normal", "normal"),
            ("bold", "bold", "normal"),
            ("italic", "normal", "italic"),
            ("bold_italic", "bold", "italic"),
        ):
            asset = fam_entry.variants.get(v_key)
            if asset and asset.available and asset.checksum_valid and asset.embedding_permitted:
                font_rules.append(
                    f"@font-face {{ font-family: '{primary_css}'; font-weight: {css_w}; "
                    f"font-style: {css_s}; src: url('{asset.path.name}'); }}"
                )

        stack: list[str] = [f"'{primary_css}'"]
        if fam_entry.family_id != "noto_sans":
            try:
                noto_var = self.registry.resolve_variant("noto_sans", allow_fallback=True)
                font_rules.append(
                    f"@font-face {{ font-family: 'ReportNoto'; src: url('{noto_var.path.name}'); }}"
                )
                stack.append("'ReportNoto'")
            except FontRegistryError:
                pass

        for hf in coverage.host_fallbacks_used:
            if hf.filename not in archived_names:
                archive_files.append((hf.path, hf.filename))
                archived_names.add(hf.filename)
            css_name = f"Host_{hf.script}"
            font_rules.append(
                f"@font-face {{ font-family: '{css_name}'; src: url('{hf.filename}'); }}"
            )
            if f"'{css_name}'" not in stack:
                stack.append(f"'{css_name}'")

        stack.append("sans-serif")
        font_stack = ", ".join(stack)
        base_pt = FONT_BASE_PT[font_size_opt]

        archive = pymupdf.Archive()
        for fpath, fname in archive_files:
            archive.add(str(fpath), path=fname)

        css = "".join(font_rules) + f"""
body {{
  font-family: {font_stack};
  font-size: {base_pt}pt;
  line-height: 1.48;
  color: #1e293b;
  margin: 0;
  padding: 0;
}}
.cover-page {{
  padding: 26pt 18pt;
  border-top: 6pt solid {theme.accent_hex};
  background: {theme.accent_soft_hex};
  border-radius: 6pt;
  break-after: page;
}}
.cover-badge {{
  font-size: 8.5pt;
  font-weight: bold;
  letter-spacing: 0.08em;
  color: {theme.accent_hex};
  text-transform: uppercase;
  margin-bottom: 10pt;
}}
.cover-title {{
  font-size: {base_pt + 10.5}pt;
  font-weight: bold;
  color: {theme.heading_hex};
  line-height: 1.22;
  margin: 0 0 8pt 0;
}}
.cover-subtitle {{
  font-size: {base_pt + 2.0}pt;
  color: #475569;
  margin: 0 0 18pt 0;
}}
.cover-meta {{
  width: 100%;
  border-collapse: collapse;
  margin-top: 12pt;
  font-size: {base_pt - 1.0}pt;
  background: #ffffff;
  border: 1px solid {theme.border_hex};
}}
.cover-meta td {{
  padding: 6pt 8pt;
  border-bottom: 1px solid #e2e8f0;
  vertical-align: top;
}}
.toc-box {{
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  padding: 10pt 12pt;
  margin-bottom: 14pt;
}}
h1 {{
  font-size: {base_pt + 6.5}pt;
  color: {theme.heading_hex};
  margin: 0 0 6pt 0;
}}
h2 {{
  font-size: {base_pt + 2.5}pt;
  color: {theme.accent_hex};
  border-bottom: 1.5pt solid {theme.border_hex};
  padding-bottom: 3pt;
  margin: 14pt 0 6pt 0;
  break-after: avoid;
}}
h3 {{
  font-size: {base_pt + 1.0}pt;
  color: #0f172a;
  margin: 10pt 0 4pt 0;
  break-after: avoid;
}}
p {{
  margin: 0 0 6.5pt 0;
}}
ul, ol {{
  margin: 2pt 0 8pt 0;
  padding-left: 16pt;
}}
li {{
  margin-bottom: 3.5pt;
}}
.summary-box {{
  background: {theme.accent_soft_hex};
  border-left: 3.5pt solid {theme.accent_hex};
  padding: 8pt 11pt;
  margin: 8pt 0 12pt 0;
}}
.notice-box {{
  background: #fffbeb;
  border: 1px solid #fde68a;
  padding: 7pt 10pt;
  margin: 8pt 0 12pt 0;
  font-size: {base_pt - 0.8}pt;
}}
.interp-tag {{
  display: inline-block;
  font-size: 7.5pt;
  font-weight: bold;
  color: {theme.accent_hex};
  background: {theme.accent_soft_hex};
  padding: 1.5pt 5pt;
  margin-bottom: 4pt;
}}
.cite-ref {{
  font-size: {base_pt - 1.5}pt;
  color: {theme.accent_hex};
  font-weight: bold;
}}
table.report-table {{
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  margin: 8pt 0 12pt 0;
  font-size: {base_pt - 1.2}pt;
  word-wrap: break-word;
}}
table.report-table th {{
  background: {theme.table_header_bg};
  color: {theme.table_header_fg};
  text-align: left;
  padding: 5pt 6pt;
  border: 1px solid {theme.border_hex};
}}
table.report-table td {{
  padding: 4.5pt 6pt;
  border: 1px solid #cbd5e1;
  vertical-align: top;
}}
table.report-table tr:nth-child(even) td {{
  background: #f8fafc;
}}
.ref-item {{
  font-size: {base_pt - 1.0}pt;
  margin-bottom: 4pt;
  color: #334155;
}}
.rtl-block {{
  direction: rtl;
  unicode-bidi: isolate;
  text-align: right;
}}
"""
        return css, archive, coverage.direction, primary_variant.path, warnings

    @staticmethod
    def _render_citation_tags(
        ref_ids: list[int],
        ref_to_cite_num: dict[int, int],
    ) -> str:
        nums = sorted(
            {
                ref_to_cite_num[r]
                for r in ref_ids
                if r in ref_to_cite_num
            }
        )
        if not nums:
            return ""
        joined = ", ".join(str(n) for n in nums)
        return f' <span class="cite-ref">[{joined}]</span>'

    def render(
        self,
        *,
        content: GeneratedReportContent,
        citations: list[ReportCitationReference],
        ref_to_cite_num: dict[int, int],
        template_id: ReportTemplateId,
        report_type_label: str,
        audience: str,
        source_filenames: list[str],
        generated_at_iso: str,
        page_size: PageSizeOption,
        font_family: str,
        allow_font_fallback: bool,
        font_size: FontSizeOption,
        include_title_page: bool,
        include_table_of_contents: bool,
        include_references: bool,
    ) -> RenderedReportPdf:
        theme = REPORT_TEMPLATES[template_id]
        full_text = self._collect_all_text(
            content=content,
            citations=citations,
            source_filenames=source_filenames,
            audience=audience,
        )
        css, archive, overall_direction, ui_font_path, warnings = self._build_css_and_archive(
            theme=theme,
            font_family=font_family,
            font_size_opt=font_size,
            allow_fallback=allow_font_fallback,
            full_text=full_text,
        )

        dir_html = ' dir="rtl"' if overall_direction == "rtl" else ""
        parts: list[str] = [
            f"<!DOCTYPE html><html{dir_html}><head><meta charset='utf-8'/><style>{css}</style></head><body>"
        ]

        # Cover / Header Block
        if include_title_page:
            parts.append('<div class="cover-page">')
            parts.append(f'<div class="cover-badge">DocuMate AI · {_esc(theme.display_name)}</div>')
            parts.append(f'<div class="cover-title"{_dir_attrs(content.title)}>{_esc(content.title)}</div>')
            if content.subtitle:
                parts.append(f'<div class="cover-subtitle"{_dir_attrs(content.subtitle)}>{_esc(content.subtitle)}</div>')
            parts.append('<table class="cover-meta">')
            parts.append(f"<tr><td><b>Report Type</b></td><td>{_esc(report_type_label)}</td></tr>")
            parts.append(f"<tr><td><b>Intended Audience</b></td><td{_dir_attrs(audience)}>{_esc(audience)}</td></tr>")
            parts.append(f"<tr><td><b>Generated At</b></td><td>{_esc(generated_at_iso)}</td></tr>")
            parts.append(
                f"<tr><td><b>Source PDFs ({len(source_filenames)})</b></td>"
                f"<td>{_esc(', '.join(source_filenames))}</td></tr>"
            )
            parts.append("</table>")
            if content.executive_summary:
                parts.append(
                    f'<div class="summary-box"><b>Executive Overview:</b> '
                    f'<span{_dir_attrs(content.executive_summary)}>{_esc(content.executive_summary)}</span></div>'
                )
            parts.append("</div>")
        else:
            parts.append(f'<h1{_dir_attrs(content.title)}>{_esc(content.title)}</h1>')
            if content.subtitle:
                parts.append(f'<p{_dir_attrs(content.subtitle)}><i>{_esc(content.subtitle)}</i></p>')

        if content.insufficient_evidence:
            parts.append(
                '<div class="notice-box"><b>Evidence Notice:</b> Available evidence across the '
                "session documents was limited or incomplete for parts of this request. Gaps are noted explicitly below.</div>"
            )

        if include_table_of_contents and content.sections:
            parts.append('<div class="toc-box"><h3>Table of Contents</h3><ol>')
            if content.executive_summary:
                parts.append("<li>Executive Summary</li>")
            if content.introduction:
                parts.append("<li>Introduction</li>")
            for sec in content.sections:
                parts.append(f"<li{_dir_attrs(sec.title)}>{_esc(sec.title)}</li>")
            if include_references and citations:
                parts.append("<li>References</li>")
            parts.append("</ol></div>")

        if content.executive_summary and not include_title_page:
            parts.append(
                f'<h2>Executive Summary</h2><div class="summary-box"><p{_dir_attrs(content.executive_summary)}>'
                f"{_esc(content.executive_summary)}{self._render_citation_tags(content.cited_ref_ids, ref_to_cite_num)}</p></div>"
            )

        if content.introduction:
            parts.append(
                f'<h2>Introduction</h2><p{_dir_attrs(content.introduction)}>{_esc(content.introduction)}</p>'
            )

        for sec_idx, sec in enumerate(content.sections, start=1):
            parts.append(f'<h2{_dir_attrs(sec.title)}>{sec_idx}. {_esc(sec.title)}</h2>')
            if sec.is_ai_interpretation:
                parts.append('<div class="interp-tag">Cross-Document Synthesis &amp; Interpretation</div>')
            sec_cite_suffix = self._render_citation_tags(sec.cited_ref_ids, ref_to_cite_num)
            if sec.summary:
                parts.append(f'<div class="summary-box"><p{_dir_attrs(sec.summary)}>{_esc(sec.summary)}{sec_cite_suffix}</p></div>')
                sec_cite_suffix = ""

            for p_idx, para in enumerate(sec.paragraphs):
                trailing = sec_cite_suffix if (p_idx == len(sec.paragraphs) - 1) else ""
                parts.append(f"<p{_dir_attrs(para)}>{_esc(para)}{trailing}</p>")

            if sec.bullets:
                parts.append("<ul>")
                for b in sec.bullets:
                    parts.append(f"<li{_dir_attrs(b)}>{_esc(b)}</li>")
                parts.append("</ul>")

            if sec.numbered_items:
                parts.append("<ol>")
                for item in sec.numbered_items:
                    parts.append(f"<li{_dir_attrs(item)}>{_esc(item)}</li>")
                parts.append("</ol>")

            for tbl in sec.tables:
                if tbl.caption:
                    parts.append(f"<p{_dir_attrs(tbl.caption)}><b>{_esc(tbl.caption)}</b></p>")
                if tbl.headers or tbl.rows:
                    parts.append('<table class="report-table">')
                    if tbl.headers:
                        parts.append(
                            "<tr>" + "".join(f"<th{_dir_attrs(h)}>{_esc(h)}</th>" for h in tbl.headers) + "</tr>"
                        )
                    for row in tbl.rows:
                        parts.append(
                            "<tr>" + "".join(f"<td{_dir_attrs(c)}>{_esc(c)}</td>" for c in row) + "</tr>"
                        )
                    parts.append("</table>")

            for sub in sec.subsections:
                parts.append(f"<h3{_dir_attrs(sub.heading)}>{_esc(sub.heading)}</h3>")
                sub_suffix = self._render_citation_tags(sub.cited_ref_ids, ref_to_cite_num)
                for p_idx, para in enumerate(sub.paragraphs):
                    trailing = sub_suffix if (p_idx == len(sub.paragraphs) - 1) else ""
                    parts.append(f"<p{_dir_attrs(para)}>{_esc(para)}{trailing}</p>")
                if sub.bullets:
                    parts.append("<ul>" + "".join(f"<li{_dir_attrs(b)}>{_esc(b)}</li>" for b in sub.bullets) + "</ul>")
                if sub.numbered_items:
                    parts.append("<ol>" + "".join(f"<li{_dir_attrs(n)}>{_esc(n)}</li>" for n in sub.numbered_items) + "</ol>")

        if content.key_findings:
            parts.append("<h2>Key Findings</h2><ul>")
            for finding in content.key_findings:
                parts.append(f"<li{_dir_attrs(finding)}>{_esc(finding)}</li>")
            parts.append("</ul>")

        if content.recommendations:
            parts.append('<h2>Recommendations</h2><div class="interp-tag">AI-Assisted Recommendations</div><ul>')
            for rec in content.recommendations:
                parts.append(f"<li{_dir_attrs(rec)}>{_esc(rec)}</li>")
            parts.append("</ul>")

        if content.limitations:
            parts.append("<h2>Limitations &amp; Evidence Gaps</h2><ul>")
            for lim in content.limitations:
                parts.append(f"<li{_dir_attrs(lim)}>{_esc(lim)}</li>")
            parts.append("</ul>")

        if content.conclusion:
            parts.append(f"<h2>Conclusion</h2><p{_dir_attrs(content.conclusion)}>{_esc(content.conclusion)}</p>")

        if include_references and citations:
            parts.append("<h2>References</h2>")
            for cite in citations:
                excerpt_part = f' — "{_esc(cite.excerpt)}"' if cite.excerpt else ""
                parts.append(
                    f'<p class="ref-item"><b>[{cite.citation_number}]</b> {_esc(cite.document_filename)} '
                    f"(Page {cite.page_number}){excerpt_part}</p>"
                )

        parts.append("</body></html>")
        html_doc = "".join(parts)

        if len(html_doc) > settings.AI_REPORT_MAX_CONTENT_CHARS * 2:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Rendered report markup exceeds maximum permitted size bounds.",
            )

        mediabox = PAGE_RECTS[page_size]
        content_rect = pymupdf.Rect(46, 52, mediabox.width - 46, mediabox.height - 56)

        raw_buf = io.BytesIO()
        writer = pymupdf.DocumentWriter(raw_buf)
        story = pymupdf.Story(html=html_doc, archive=archive)

        more = 1
        pages_rendered = 0
        max_pages = settings.AI_REPORT_MAX_PAGES
        while more:
            if pages_rendered >= max_pages:
                writer.close()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Generated report exceeded maximum allowed limit of {max_pages} pages.",
                )
            device = writer.begin_page(mediabox)
            more, _ = story.place(content_rect)
            story.draw(device, content_rect)
            writer.end_page()
            pages_rendered += 1
        writer.close()

        raw_bytes = raw_buf.getvalue()
        if not raw_bytes or pages_rendered <= 0:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="PDF report renderer produced an empty document.",
            )

        fonts_used: set[str] = set()
        stamped = pymupdf.open("pdf", raw_bytes)
        try:
            total_pages = len(stamped)
            if total_pages <= 0:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Generated PDF contains zero pages.",
                )
            safe_header = re.sub(r"[^\x20-\x7e]", "_", content.title)[:56]
            for page_idx, page in enumerate(stamped, start=1):
                for ft in page.get_fonts():
                    if len(ft) >= 4 and ft[3]:
                        fonts_used.add(str(ft[3]))
                if not (include_title_page and page_idx == 1):
                    header_rect = pymupdf.Rect(46, 22, mediabox.width - 46, 42)
                    page.insert_textbox(
                        header_rect,
                        f"DocuMate AI Report  |  {safe_header}",
                        fontsize=8,
                        fontname="ReportUiFont",
                        fontfile=str(ui_font_path),
                        color=(0.42, 0.48, 0.56),
                        align=pymupdf.TEXT_ALIGN_LEFT,
                    )
                footer_rect = pymupdf.Rect(46, mediabox.height - 40, mediabox.width - 46, mediabox.height - 18)
                page.insert_textbox(
                    footer_rect,
                    f"Page {page_idx} of {total_pages}",
                    fontsize=8,
                    fontname="ReportUiFont",
                    fontfile=str(ui_font_path),
                    color=(0.42, 0.48, 0.56),
                    align=pymupdf.TEXT_ALIGN_CENTER,
                )
            final_bytes = stamped.tobytes(garbage=3, deflate=True)
        finally:
            stamped.close()

        # Verify PDF integrity & extractable searchable text using both PyMuPDF and pypdf
        with pymupdf.open("pdf", final_bytes) as verify_fitz:
            if len(verify_fitz) <= 0:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Generated PDF failed PyMuPDF verification.",
                )
            extracted_sample = "".join(p.get_text("text") for p in verify_fitz[:2])
            if not extracted_sample.strip():
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Generated PDF contains no searchable text layer.",
                )

        reader = PdfReader(io.BytesIO(final_bytes))
        if len(reader.pages) != pages_rendered:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Generated PDF failed pypdf structural verification.",
            )

        return RenderedReportPdf(
            pdf_bytes=final_bytes,
            page_count=len(reader.pages),
            fonts_used=sorted(fonts_used),
            text_direction=overall_direction,
            warnings=warnings,
        )
