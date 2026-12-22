# DocuMate AI — Phase 12 Task 3: Named Entity Recognition (NER) Guide

## 1. Overview
**Named Entity Recognition** (`/tools/recognize-pdf-entities`) identifies and categorizes named entities in user-owned PDFs—using PyMuPDF digital text extraction with automatic Phase 10 RapidOCR fallback on scanned pages—and returns verified multi-page provenance without inventing entities or losing distinct similar names.

---

## 2. Supported Entity Categories
1. `PERSON` — Full names, authors, signatories, directors, employees, customers.
2. `ORGANIZATION` — Companies, government departments, universities, banks, hospitals, NGOs.
3. `LOCATION` — Countries, states, cities, towns, buildings, street addresses, postal locations.
4. `DATE_TIME` — Dates, times, date ranges, deadlines, appointment/effective/expiry dates.
5. `FINANCIAL` — Monetary amounts, currencies, tax values, payment references, transaction IDs.
6. `CONTACT` — Email addresses, phone numbers, website URLs, fax numbers.
7. `IDENTIFIER` — Invoice, registration, contract, account, case, and document IDs.
8. `OTHER` — Meaningful named entities outside the seven core categories.

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/recognize-entities`
- **Authentication:** Required (`get_current_user`).
- **BYOK Requirement:** Strictly resolves the authenticated user's Fernet-encrypted OpenAI API key via `AiChatService.resolve_user_ai_provider`. Untrusted `api_key` body fields are rejected (`extra="forbid"`) and no shared owner key is ever used.
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on foreign PDFs) and shares `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`RecognizeEntitiesResponse`)
```json
{
  "document_id": "uuid",
  "document_filename": "example.pdf",
  "entities": [
    {
      "entity_text": "Example Company Ltd",
      "entity_type": "ORGANIZATION",
      "normalized_value": "Example Company Ltd",
      "context": "Issued by Example Company Ltd",
      "page_numbers": [1, 3],
      "certainty": "explicit",
      "extraction_source": "digital_text"
    }
  ],
  "entity_counts": {
    "PERSON": 0,
    "ORGANIZATION": 1,
    "LOCATION": 0,
    "DATE_TIME": 0,
    "FINANCIAL": 0,
    "CONTACT": 0,
    "IDENTIFIER": 0,
    "OTHER": 0
  },
  "total_entities": 1,
  "total_pages": 3,
  "digital_pages_count": 3,
  "ocr_pages_count": 0,
  "chunks_processed": 2,
  "map_reduce_used": false,
  "insufficient_information": false,
  "model_used": "gpt-4o-mini"
}
```

---

## 4. Deduplication, Provenance & Security
1. **Exact Normalized Key Deduplication:** Repeated mentions matching `(lowercase_entity_text, entity_type)` across pages or batches merge their verified `page_numbers` and prefer `explicit` certainty while preserving distinct entities with similar names (e.g., `"Acme Corp"` vs `"Acme Logistics"`).
2. **Verified Source & Page References:** `page_numbers` outside extracted pages are stripped, and `extraction_source` (`digital_text`, `ocr`, or `mixed`) is computed directly from the actual extraction source of each cited page.
3. **Strict JSON & Prompt Guards:** Malformed non-JSON or non-list entity responses fail with HTTP `502` instead of fabricating entities; PDF excerpts are wrapped inside `<document_excerpt>` untrusted-data tags, and logs never emit extracted PII or API keys.

---

## 5. Known Limitations
1. **Stateless Execution:** Entity recognition results are returned per request (exportable via **Copy Entities** and **Download JSON**) without adding persistence tables or database migrations.
2. **Ultra-Large Document Batch Sampling:** PDFs spanning more than `16` `12,000`-character batches (`~192,000` chars) sample `16` evenly spaced batches across the document to stay within timeouts.
3. **Synchronous Execution:** Runs inline inside FastAPI requests with a `120s` frontend timeout.
