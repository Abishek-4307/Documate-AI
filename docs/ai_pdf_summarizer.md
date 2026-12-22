# DocuMate AI — Phase 12 Task 1: AI PDF Summarization Guide

## 1. Overview
**AI PDF Summarizer** (`/tools/ai-pdf-summarizer`) produces structured, document-grounded summaries of user-owned PDFs without inventing details or leaking sensitive keys. It reuses the existing Phase 11 BYOK OpenAI provider infrastructure, Phase 10 OCR automatic fallback for scanned PDFs, and Phase 8 page rendering for clickable page verification.

---

## 2. Requirements & BYOK Integration
- **Personal OpenAI API Key Required:** Summarization resolves strictly the authenticated user's Fernet-encrypted key from `user_ai_configs` (`PUT /api/v1/ai-chat/config` via `/settings/ai` or Profile).
- **No Global Key Fallback & No Untrusted Overrides:** Requests never fall back to a shared owner key and `SummarizePdfRequest` (`extra="forbid"`) rejects any client-supplied key fields.
- **No New Migration Needed:** Summarization executes cleanly against the existing Phase 11 database schema (`documents`, `user_ai_configs`).

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/summarize`
- **Authentication:** Required (`get_current_user`).
- **Ownership:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on foreign or missing PDFs).
- **Rate Limiting:** Shares the per-user sliding-window limiter (`AiChatRateLimiter`, HTTP `429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555",
  "summary_length": "medium"
}
```
Supported `summary_length` options:
- `short` — Concise executive brief (`~120–200` words, up to `4` bullets per list, `max_tokens=700`)
- `medium` — Balanced synthesis (`~280–450` words, up to `6` bullets per list, `max_tokens=1150`)
- `detailed` — Comprehensive breakdown (`~550–950` words, up to `10` bullets per list, `max_tokens=1800`)

#### Response Sections
- `overview`, `executive_summary`, `summary`
- `main_topics`, `important_points`, `key_findings`, `important_dates_and_figures`, `conclusions`
- `page_references`: verified `[{ page_number, source_type, note }]` strictly matching extracted pages
- `insufficient_information`, `total_pages`, `digital_pages_count`, `ocr_pages_count`, `chunks_processed`, `map_reduce_used`, `model_used`

---

## 4. Processing & Grounding Safeguards
1. **Digital + OCR Extraction:** Preserves embedded digital text via PyMuPDF and invokes Phase 10 OCR only on pages below `OCR_PAGE_TEXT_MIN_CHARS`. Empty or blank PDFs return HTTP `400`.
2. **Map-Reduce for Large PDFs:** Single-pass summarization is used for documents fitting within `12,000` input chars; larger documents are chunked into bounded batches (up to `16` evenly covered batches), summarized per segment, and synthesized in a reduce stage.
3. **Prompt-Injection Defense:** Document text is wrapped inside `<document_excerpt>` tags declared as **untrusted passive data**; hallucinated page numbers outside extracted pages are discarded automatically.

---

## 5. Known Limitations
1. **Stateless Output:** Generated summaries are returned directly in the response (copyable via **Copy Summary**) rather than persisted to a separate summary-history table.
2. **Ultra-Large Book Sampling:** Documents exceeding `16` `12,000`-character batches (`~192,000` characters) sample `16` evenly spaced batches across start, middle, and end pages to stay within API timeouts and token budgets.
3. **Synchronous Request Execution:** Summarization runs synchronously inside FastAPI with a `120s` frontend timeout.
