# DocuMate AI — Phase 12 Task 4: Table & Structured Data Extraction Guide

## 1. Overview
**Table & Data Extraction** (`/tools/extract-pdf-tables`) extracts structured tables and row/column data from user-owned PDFs using a hybrid strategy:
1. **Deterministic PDF Grid Extraction First (`PyMuPDF` `page.find_tables()`):** Extracts crisp vector-grid tables directly on digital pages with zero unnecessary AI calls (`model_used: null` when purely deterministic), preserving headers, blank cells, and numeric/financial strings verbatim.
2. **OCR Fallback (`Phase 10 RapidOCR`):** Runs automatically on scanned/low-text pages (`len(digital_text) < OCR_PAGE_TEXT_MIN_CHARS`) while preserving row/column line spacing (`_format_ocr_lines_spatially`).
3. **BYOK AI-Assisted Structuring:** Reuses Phase 11 `AiChatService.resolve_user_ai_provider` only when ambiguous tables, borderless columnar tables (`_looks_like_tabular_text`), or OCR pages require semantic column alignment.

---

## 2. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/extract-tables`
- **Authentication:** Required (`get_current_user`).
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on inaccessible PDFs) and shares `AiChatRateLimiter` (`429`).
- **BYOK Policy:** Crisp digital grid tables extract without requiring a configured OpenAI API key. Whenever scanned OCR or borderless/ambiguous pages require AI structuring, `resolve_user_ai_provider` enforces the authenticated user's encrypted OpenAI API key (`400` if missing). Untrusted request fields are rejected (`extra="forbid"`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`ExtractTablesResponse`)
```json
{
  "document_id": "uuid",
  "document_filename": "financials.pdf",
  "tables": [
    {
      "table_id": "table_1",
      "title": "Q4 Revenue Breakdown",
      "page_numbers": [1, 2],
      "headers": ["SKU", "Amount"],
      "rows": [
        { "row_index": 0, "cells": ["A-100", "$1,250.50"] }
      ],
      "row_count": 1,
      "column_count": 2,
      "extraction_source": "digital_text",
      "extraction_method": "native_pdf",
      "merged_across_pages": true,
      "confidence": "high"
    }
  ],
  "total_tables": 1,
  "total_pages": 2,
  "digital_pages_count": 2,
  "ocr_pages_count": 0,
  "ai_assisted": false,
  "truncated": false,
  "warnings": [],
  "insufficient_information": false,
  "model_used": null
}
```

---

## 3. Multi-Page Continuations, Export & Safeguards
1. **Consecutive Continuation Merging & Deduplication:** Multi-page tables sharing identical normalized headers (`column_count >= 2`) across consecutive pages merge cleanly into one table with merged `page_numbers` and sequential `row_index` numbering; duplicate signatures are deduplicated; tables receive clean sequential IDs (`table_1`, `table_2`, ...).
2. **Bounded AI Batching:** AI structuring caps batches at `MAX_SUMMARY_BATCHES` (`16`); larger documents return extracted results with `truncated: true` and an explicit notice in `warnings`.
3. **Strict Parsing & Grounding:** Malformed non-JSON or non-list AI responses fail with HTTP `502` instead of fabricating rows or numbers; page numbers outside extracted pages are stripped.
4. **CSV & JSON Export:** The frontend workspace supports RFC 4180-compliant per-table CSV download (escaping commas, double quotes, and newlines), individual table copy, Copy All Tables, Download All JSON, horizontally scrollable tables, and clickable PDF page previews (`CitedPagePreviewModal`).

---

## 4. Known Limitations
- Complex nested multi-level merged headers or heavily skewed camera scans without clear alignment may fall back to `medium` or `low` confidence.
- Borderless plain-text tables and scanned OCR tables require a configured BYOK OpenAI API key, whereas pure digital grid tables run deterministically on the backend.
