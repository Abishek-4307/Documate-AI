"""Dedicated export service for AI Structured Reports (JSON, TXT, CSV, PDF)."""

import csv
import html
import io
import re

import pymupdf

from app.schemas.ai_intelligence import GenerateReportResponse, ReportExportFormat

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
FILENAME_CLEAN_RE = re.compile(r"[^A-Za-z0-9._-]+")
SSN_MASK_RE = re.compile(r"\b(\d{3})-(\d{2})-(\d{4})\b")
LONG_ID_DIGIT_RE = re.compile(r"(?<![.,$\d])\b(\d{10,19})\b(?![.,\d])")


def mask_sensitive_text(text: str | None) -> str:
    """Redact SSNs and long 10-19 digit identifiers while preserving numbers/currencies."""
    if not text:
        return ""
    masked = SSN_MASK_RE.sub(r"***-**-\3", text)
    masked = LONG_ID_DIGIT_RE.sub(lambda m: "****" + m.group(1)[-4:], masked)
    return masked


def sanitize_export_filename(original_filename: str, report_type: str, ext: str) -> str:
    """Build a safe download filename free of path separators or control characters."""
    base = (original_filename or "document").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    stem = re.sub(r"\.pdf$", "", base, flags=re.IGNORECASE)
    safe_stem = FILENAME_CLEAN_RE.sub("_", stem).strip("._-") or "document"
    safe_type = FILENAME_CLEAN_RE.sub("_", report_type.lower()).strip("_") or "report"
    return f"{safe_stem[:60]}_{safe_type}_report.{ext}"


def sanitize_csv_cell(value: object) -> str:
    """Mitigate CSV spreadsheet formula injection while preserving normal values."""
    text = mask_sensitive_text(str(value or ""))
    if text and text[0] in FORMULA_PREFIXES:
        return f"'{text}"
    if text and text.lstrip() and text.lstrip()[0] in ("=", "+", "-", "@"):
        return f"'{text}"
    return text


class ReportExportService:
    """Transforms validated structured reports into JSON, TXT, CSV, or PDF downloads."""

    @staticmethod
    def export_report(
        report: GenerateReportResponse,
        export_format: ReportExportFormat,
    ) -> tuple[bytes, str, str]:
        """Return (bytes_content, media_type, sanitized_filename) for the requested format."""
        if export_format == "json":
            filename = sanitize_export_filename(report.document.filename, report.report_type, "json")
            return ReportExportService.export_json(report), "application/json; charset=utf-8", filename
        if export_format == "txt":
            filename = sanitize_export_filename(report.document.filename, report.report_type, "txt")
            return ReportExportService.export_txt(report), "text/plain; charset=utf-8", filename
        if export_format == "csv":
            filename = sanitize_export_filename(report.document.filename, report.report_type, "csv")
            return ReportExportService.export_csv(report), "text/csv; charset=utf-8", filename
        if export_format == "pdf":
            filename = sanitize_export_filename(report.document.filename, report.report_type, "pdf")
            return ReportExportService.export_pdf(report), "application/pdf", filename
        raise ValueError(f"Unsupported export format: {export_format}")

    @staticmethod
    def export_json(report: GenerateReportResponse) -> bytes:
        return report.model_dump_json(indent=2).encode("utf-8")

    @staticmethod
    def export_txt(report: GenerateReportResponse) -> bytes:
        lines: list[str] = [
            mask_sensitive_text(report.report_title),
            "=" * min(72, max(24, len(report.report_title))),
            f"Source Document : {mask_sensitive_text(report.document.filename)}",
            f"Report Type     : {report.report_type}",
            f"Generated At    : {report.generated_at}",
            (
                f"Pages Analyzed  : {report.document.total_pages} "
                f"({report.document.digital_pages_count} digital, {report.document.ocr_pages_count} OCR)"
            ),
            f"Model           : {report.model_used}",
        ]
        if report.representative_sampling_used:
            lines.append("Sampling Note   : Representative sampling used due to document length.")
        if report.insufficient_information:
            lines.append("Coverage Notice : Limited evidence in source PDF; gaps noted below.")

        for section in report.sections:
            lines.extend(["", f"## {mask_sensitive_text(section.title)} [{section.basis}]"])
            if section.page_references:
                lines.append(f"Pages: {', '.join(map(str, section.page_references))}")
            lines.append(mask_sensitive_text(section.content))
            for item in section.items:
                val_part = f" ({mask_sensitive_text(item.value)})" if item.value else ""
                status_part = f" [{mask_sensitive_text(item.status)}]" if item.status else ""
                pages_part = (
                    f" [Pages: {', '.join(map(str, item.page_references))}]"
                    if item.page_references
                    else ""
                )
                lines.append(
                    f"  - [{item.importance}] {mask_sensitive_text(item.label)}{val_part}{status_part}: "
                    f"{mask_sensitive_text(item.detail)}{pages_part}"
                )

        if report.key_findings:
            lines.extend(["", "## Key Findings"])
            for finding in report.key_findings:
                lines.append(f"  * {mask_sensitive_text(finding)}")

        if report.important_warnings:
            lines.extend(["", "## Important Warnings"])
            for warning in report.important_warnings:
                lines.append(f"  ! {mask_sensitive_text(warning)}")

        if report.limitations:
            lines.extend(["", "## Limitations"])
            for limitation in report.limitations:
                lines.append(f"  - {mask_sensitive_text(limitation)}")

        return "\n".join(lines).encode("utf-8")

    @staticmethod
    def export_csv(report: GenerateReportResponse) -> bytes:
        buf = io.StringIO(newline="")
        writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL)
        writer.writerow(["section", "item", "description", "value", "importance", "page_references"])

        for section in report.sections:
            sec_pages = ", ".join(map(str, section.page_references))
            writer.writerow(
                [
                    sanitize_csv_cell(section.title),
                    sanitize_csv_cell("Section Summary"),
                    sanitize_csv_cell(section.content),
                    sanitize_csv_cell(section.basis),
                    sanitize_csv_cell("MEDIUM"),
                    sanitize_csv_cell(sec_pages),
                ]
            )
            for item in section.items:
                item_pages = ", ".join(map(str, item.page_references))
                writer.writerow(
                    [
                        sanitize_csv_cell(section.title),
                        sanitize_csv_cell(item.label),
                        sanitize_csv_cell(item.detail),
                        sanitize_csv_cell(item.value or item.status or ""),
                        sanitize_csv_cell(item.importance),
                        sanitize_csv_cell(item_pages),
                    ]
                )

        for finding in report.key_findings:
            writer.writerow(
                [
                    "Key Findings",
                    "Finding",
                    sanitize_csv_cell(finding),
                    "",
                    "HIGH",
                    "",
                ]
            )

        for warning in report.important_warnings:
            writer.writerow(
                [
                    "Important Warnings",
                    "Warning",
                    sanitize_csv_cell(warning),
                    "",
                    "HIGH",
                    "",
                ]
            )

        for limitation in report.limitations:
            writer.writerow(
                [
                    "Limitations",
                    "Limitation",
                    sanitize_csv_cell(limitation),
                    "",
                    "LOW",
                    "",
                ]
            )

        return buf.getvalue().encode("utf-8")

    @staticmethod
    def export_pdf(report: GenerateReportResponse) -> bytes:
        """Render a clean multi-page PDF report using PyMuPDF Story with strict HTML escaping."""
        esc = lambda val: html.escape(mask_sensitive_text(str(val or "")), quote=True)

        parts: list[str] = [
            "<!DOCTYPE html><html><head><style>",
            "body { font-family: sans-serif; color: #1e293b; font-size: 10pt; line-height: 1.45; }",
            "h1 { font-size: 17pt; color: #0f172a; margin-bottom: 4pt; }",
            ".meta { background: #f8fafc; border: 1px solid #cbd5e1; padding: 8pt; margin-bottom: 14pt; font-size: 9pt; }",
            ".meta td { padding: 2pt 6pt; vertical-align: top; }",
            "h2 { font-size: 12.5pt; color: #312e81; border-bottom: 1px solid #cbd5e1; padding-bottom: 3pt; margin-top: 14pt; margin-bottom: 6pt; }",
            "p { margin-top: 0; margin-bottom: 7pt; }",
            ".badge { font-size: 8pt; color: #475569; margin-bottom: 5pt; }",
            "table.items { width: 100%; border-collapse: collapse; margin-top: 4pt; margin-bottom: 10pt; font-size: 9pt; }",
            "table.items th { background: #eef2ff; color: #1e1b4b; text-align: left; padding: 4pt 6pt; border: 1px solid #c7d2fe; }",
            "table.items td { padding: 4pt 6pt; border: 1px solid #e2e8f0; vertical-align: top; }",
            "ul { margin-top: 2pt; margin-bottom: 8pt; padding-left: 16pt; }",
            "li { margin-bottom: 3pt; }",
            ".warn { background: #fffbeb; border: 1px solid #fde68a; padding: 7pt; margin-top: 10pt; }",
            "</style></head><body>",
            f"<h1>{esc(report.report_title)}</h1>",
            "<table class='meta' width='100%'>",
            f"<tr><td><b>Source PDF:</b></td><td>{esc(report.document.filename)}</td>"
            f"<td><b>Report Type:</b></td><td>{esc(report.report_type)}</td></tr>",
            f"<tr><td><b>Generated:</b></td><td>{esc(report.generated_at)}</td>"
            f"<td><b>Pages:</b></td><td>{report.document.total_pages} ({report.document.digital_pages_count} digital, {report.document.ocr_pages_count} OCR)</td></tr>",
            "</table>",
        ]

        if report.representative_sampling_used:
            parts.append(
                "<div class='warn'><b>Sampling Notice:</b> Document exceeded bounded batch limits; "
                "representative multi-page sections were analyzed cleanly.</div>"
            )

        for section in report.sections:
            parts.append(f"<h2>{esc(section.title)}</h2>")
            meta_bits = [f"Basis: {esc(section.basis)}"]
            if section.page_references:
                meta_bits.append(f"Pages: {esc(', '.join(map(str, section.page_references)))}")
            parts.append(f"<div class='badge'>{' | '.join(meta_bits)}</div>")
            parts.append(f"<p>{esc(section.content)}</p>")

            if section.items:
                parts.append(
                    "<table class='items'><tr><th>Item</th><th>Detail</th><th>Value / Status</th><th>Priority</th><th>Pages</th></tr>"
                )
                for item in section.items:
                    val_str = item.value or item.status or "-"
                    pages_str = ", ".join(map(str, item.page_references)) if item.page_references else "-"
                    parts.append(
                        "<tr>"
                        f"<td><b>{esc(item.label)}</b></td>"
                        f"<td>{esc(item.detail)}</td>"
                        f"<td>{esc(val_str)}</td>"
                        f"<td>{esc(item.importance)}</td>"
                        f"<td>{esc(pages_str)}</td>"
                        "</tr>"
                    )
                parts.append("</table>")

        if report.key_findings:
            parts.append("<h2>Key Findings</h2><ul>")
            for finding in report.key_findings:
                parts.append(f"<li>{esc(finding)}</li>")
            parts.append("</ul>")

        if report.important_warnings:
            parts.append("<h2>Important Warnings</h2><div class='warn'><ul>")
            for warning in report.important_warnings:
                parts.append(f"<li>{esc(warning)}</li>")
            parts.append("</ul></div>")

        if report.limitations:
            parts.append("<h2>Limitations</h2><ul>")
            for limitation in report.limitations:
                parts.append(f"<li>{esc(limitation)}</li>")
            parts.append("</ul>")

        parts.append("</body></html>")
        html_source = "".join(parts)

        raw_buf = io.BytesIO()
        writer = pymupdf.DocumentWriter(raw_buf)
        story = pymupdf.Story(html=html_source)
        mediabox = pymupdf.Rect(0, 0, 595, 842)
        content_rect = pymupdf.Rect(50, 54, 545, 782)

        more = 1
        while more:
            device = writer.begin_page(mediabox)
            more, _ = story.place(content_rect)
            story.draw(device, content_rect)
            writer.end_page()
        writer.close()

        # Stamp clean page numbers & subtle footer metadata on every rendered page
        numbered_doc = pymupdf.open("pdf", raw_buf.getvalue())
        try:
            total_pages = len(numbered_doc)
            footer_left = mask_sensitive_text(report.document.filename)[:48]
            for page_idx, page in enumerate(numbered_doc, start=1):
                footer_rect = pymupdf.Rect(50, 794, 545, 820)
                page.insert_textbox(
                    footer_rect,
                    f"DocuMate AI Report — {footer_left}   |   Page {page_idx} of {total_pages}",
                    fontsize=8,
                    color=(0.45, 0.5, 0.58),
                    align=pymupdf.TEXT_ALIGN_CENTER,
                )
            return numbered_doc.tobytes()
        finally:
            numbered_doc.close()
