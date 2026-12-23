# DocuMate AI — Phase 12 Task 9: AI Structured Reports & Multi-Format Export Guide

## 1. Overview
**AI Structured Reports** (`/tools/structured-report`) compiles customizable, auditable reports from user-owned digital and OCR-scanned PDFs—supporting 7 specialized templates, per-section inclusion toggles, optional focus instructions, and clean downloads in **JSON**, **TXT**, **CSV**, and multi-page **PDF**.

---

## 2. Supported Report Types & Section Options
1. `EXECUTIVE_SUMMARY` — `document_overview`, `executive_summary`, `important_insights`, `conclusion`
2. `DETAILED_DOCUMENT_ANALYSIS` — All 7 sections enabled by default
3. `FINANCIAL_REPORT` — `document_overview`, `executive_summary`, `financial_information`, `important_insights`, `action_items`, `conclusion`
4. `LEGAL_DOCUMENT_REPORT` — `document_overview`, `key_information`, `important_insights`, `action_items`, `conclusion`
5. `ACTION_ITEMS_REPORT` — `document_overview`, `action_items`, `conclusion`
6. `DOCUMENT_REVIEW_REPORT` — `document_overview`, `executive_summary`, `important_insights`, `action_items`, `conclusion`
7. `CUSTOM_REPORT` — `document_overview`, `executive_summary`, `key_information`, `important_insights`, `conclusion` (+ optional `custom_instructions` up to 800 characters)

Every template supports per-section overrides (`include_document_overview`, `include_summary`, `include_key_information`, `include_insights`, `include_action_items`, `include_financial_information`, `include_conclusion`). Disabled sections are strictly omitted from generation and output.

---

## 3. Authenticated API Endpoints

### `POST /api/v1/ai-intelligence/generate-report`
- **Authentication & BYOK:** Requires `get_current_user` (`401`), enforces `DocumentRepository.get_by_id_for_user` (`404`), resolves the user's encrypted OpenAI API key via `AiChatService.resolve_user_ai_provider` (`400` if unconfigured), and applies shared `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555",
  "report_type": "EXECUTIVE_SUMMARY",
  "custom_instructions": "Focus on renewal clauses and liability limits."
}
```

#### Response Structure (`GenerateReportResponse`)
```json
{
  "document": {
    "document_id": "uuid",
    "filename": "document.pdf",
    "total_pages": 20,
    "digital_pages_count": 20,
    "ocr_pages_count": 0
  },
  "report_type": "EXECUTIVE_SUMMARY",
  "report_title": "Executive Summary Report — document.pdf",
  "generated_at": "2026-12-23T03:15:00Z",
  "sections_included": ["document_overview", "executive_summary", "important_insights", "conclusion"],
  "sections": [
    {
      "section_id": "executive_summary",
      "title": "Executive Summary",
      "content": "Summary narrative.",
      "items": [],
      "page_references": [1, 2],
      "basis": "EVIDENCE"
    }
  ],
  "key_findings": [],
  "important_warnings": [],
  "limitations": [],
  "insufficient_information": false,
  "representative_sampling_used": false,
  "model_used": "gpt-4o-mini"
}
```

### `POST /api/v1/ai-intelligence/export-report`
- **Authentication & Ownership:** Validates authenticated user and document ownership (`404` on foreign document IDs). Streams clean in-memory downloads without persisting generated reports on disk.
- **Export Formats (`ReportExportService`):**
  - **JSON (`json`):** Complete UTF-8 structured JSON payload.
  - **TXT (`txt`):** Human-readable text layout with clear headings and itemized citations.
  - **CSV (`csv`):** Tabular columns (`section, item, description, value, importance, page_references`) with strict RFC 4180 quoting and spreadsheet formula-injection prefixing (`'=`, `'+`, `'-`, `'@`).
  - **PDF (`pdf`):** Multi-page Unicode-safe PDF rendered via `PyMuPDF` `Story` with HTML-escaped content, styled tables, margins, and per-page `"Page X of Y"` footers.

---

## 4. Security & Limitations
- PDF excerpts wrap inside `<document_excerpt>` tags and `custom_instructions` wrap inside `<custom_focus_request>` tags with strict prompt isolation so custom instructions cannot override security boundaries or fabricate facts.
- Sensitive SSNs and long 10–19 digit numbers are masked across reports and exports (`***-**-6789`, `****4444`); export filenames are sanitized; API keys never appear in exports or logs.
- Documents exceeding `MAX_REPORT_BATCHES` (`6`) use bounded representative sampling and set `representative_sampling_used: true` with an explicit note in `limitations`.
