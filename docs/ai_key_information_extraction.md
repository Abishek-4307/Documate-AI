# DocuMate AI — Phase 12 Task 2: AI Key Information Extraction Guide

## 1. Overview
**Extract Key Information** (`/tools/extract-pdf-information`) inspects an authenticated user's uploaded PDF—using PyMuPDF for digital text and Phase 10 RapidOCR fallback for scanned pages—and returns verified, structured JSON without forcing inapplicable categories or inventing missing fields.

---

## 2. Supported Information Categories
1. **Document Information (`document_details`):** `title`, `document_type`, `document_number`, `reference_number`, `document_date`, `language`, `issuing_organization`.
2. **People and Organizations (`people_and_organizations`):** Entities tagged with `category` (`person`, `organization`, `company`, `government_department`, `institution`, `contact_person`, `other`), optional `role`, `certainty` (`explicit` vs `inferred`), and verified `page_numbers`.
3. **Important Dates (`important_dates`):** Dated entries (`Issue Date`, `Effective Date`, `Expiry Date`, `Due Date`, `Appointment Date`, etc.) with `certainty` and `page_numbers`.
4. **Financial Information (`financial_information`):** `total_amount`, `subtotal`, `tax_amount`, `discounts`, `currency`, `payment_due`, `invoice_number`, `transaction_reference`, `additional_items`, `certainty`, and `page_numbers`.
5. **Contact Information (`contact_information`):** `emails`, `phone_numbers`, `postal_addresses`, `websites`, `certainty`, and `page_numbers`.
6. **Other Important Details (`other_important_details`):** Identification/registration/account/case numbers, contract references, and key clauses with `certainty` and `page_numbers`.

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/extract-information`
- **Authentication:** Required (`get_current_user`).
- **BYOK Requirement:** Strictly resolves the authenticated user's Fernet-encrypted OpenAI API key via `AiChatService.resolve_user_ai_provider`. Never accepts an untrusted `api_key` in the request body (`extra="forbid"`) or falls back to a shared key.
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on foreign PDFs) and shares `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`ExtractInformationResponse`)
Returns:
- `document_id`, `document_filename`, `document_type`
- `extracted_information`: `{ document_details, people_and_organizations, important_dates, financial_information, contact_information, other_important_details, inferred_fields }`
- `page_references`: Verified `[{ page_number, source_type, note }]`
- `insufficient_information`, `total_pages`, `digital_pages_count`, `ocr_pages_count`, `chunks_processed`, `map_reduce_used`, `model_used`

---

## 4. Processing, Deduplication & Security
1. **Large Document Map-Reduce Merging:** Documents exceeding `12,000` characters are processed across bounded batches (`MAX_SUMMARY_BATCHES = 16`) and merged deterministically in Python—deduplicating entities, dates, contacts, and details across pages while preserving the union of verified `page_numbers` and preferring `explicit` certainty.
2. **Strict JSON & Grounding Validation:** Malformed non-JSON model responses raise HTTP `502` rather than returning fabricated output. Invalid or hallucinated page numbers outside extracted pages are stripped cleanly.
3. **Prompt-Injection & PII Hygiene:** Document text is isolated inside `<document_excerpt>` untrusted-data boundaries, and application logs never record extracted PII, financial data, or API keys.

---

## 5. Known Limitations
1. **Stateless Execution:** Extracted results are returned in the response (with **Copy Text** and **Download JSON** export in `/tools/extract-pdf-information`) without adding persistence tables or database migrations.
2. **Ultra-Large Book Coverage:** PDFs exceeding `16` `12,000`-character batches (`~192,000` chars) sample `16` evenly distributed batches across the document to stay within timeouts.
3. **Synchronous Processing:** Runs inline inside FastAPI requests with a `120s` frontend timeout.
