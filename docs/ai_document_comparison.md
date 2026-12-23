# DocuMate AI — Phase 12 Task 8: AI Document Comparison Guide

## 1. Overview
**AI Document Comparison** (`/tools/compare-pdfs`) compares any two user-owned PDFs (`Document A` and `Document B`) using both deterministic text-level diff pre-checks and semantic BYOK AI analysis—with automatic Phase 10 RapidOCR fallback on scanned pages and clickable page links into both source PDFs.

---

## 2. Comparison Categories, Change Types & Importance Levels
- **Categories:** `CONTENT`, `FINANCIAL`, `DATE_DEADLINE`, `ENTITY`, `STRUCTURAL`, `OTHER`.
- **Change Types:** `ADDED`, `REMOVED`, `MODIFIED`, `UNCHANGED`, `CONFLICTING`.
- **Importance Levels:** `HIGH`, `MEDIUM`, `LOW`.
- **Designation:** `EVIDENCE` vs `INTERPRETATION`.

Neither PDF is assumed to be older or newer; page-number-only lines and formatting noise are filtered out before semantic comparison.

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/compare-documents`
- **Authentication & Ownership:** Requires `get_current_user` (`401`) and verifies ownership of BOTH `document_a_id` and `document_b_id` (`404` if either is inaccessible).
- **Distinct Document Guard:** Identical `document_a_id == document_b_id` requests are rejected (`422` / `400`).
- **BYOK & Rate Limit:** Resolves the user's Fernet-encrypted OpenAI API key via `AiChatService.resolve_user_ai_provider` (`400` if unconfigured) and enforces `AiChatRateLimiter` (`429`). Rejects unexpected fields via `extra="forbid"`.

#### Request Body
```json
{
  "document_a_id": "11111111-2222-3333-4444-555555555555",
  "document_b_id": "66666666-7777-8888-9999-000000000000"
}
```

#### Response Structure (`CompareDocumentsResponse`)
```json
{
  "document_a": { "document_id": "uuid", "filename": "contract_v1.pdf", "total_pages": 10, "digital_pages_count": 10, "ocr_pages_count": 0 },
  "document_b": { "document_id": "uuid", "filename": "contract_v2.pdf", "total_pages": 12, "digital_pages_count": 12, "ocr_pages_count": 0 },
  "comparison_summary": "Summary of major similarities and differences.",
  "documents_related": true,
  "similarities": [],
  "differences": [
    {
      "id": "difference-1",
      "category": "FINANCIAL",
      "change_type": "MODIFIED",
      "title": "Payment amount changed",
      "description": "The payment amount differs between the documents.",
      "document_a_value": "₹50,000",
      "document_b_value": "₹60,000",
      "importance": "HIGH",
      "basis": "EVIDENCE",
      "document_a_page_references": [3],
      "document_b_page_references": [4]
    }
  ],
  "added_sections": [],
  "removed_sections": [],
  "important_changes": [],
  "deterministic_diff_highlights": [],
  "insufficient_information": false,
  "document_a_pages_processed": 10,
  "document_b_pages_processed": 12,
  "representative_sampling_used": false,
  "model_used": "gpt-4o-mini"
}
```

---

## 4. Security, Masking & Sampling Limitations
- **Independent Page Validation:** `document_a_page_references` are validated strictly against Document A's extracted pages, and `document_b_page_references` strictly against Document B's extracted pages.
- **Sensitive Identifier Masking:** Full SSNs and long 10–19 digit account/card/ID numbers are automatically masked (`***-**-6789`, `****4444`) before storage/return in comparison fields without masking formatted currency amounts.
- **Untrusted Data Boundaries:** Each PDF wraps separately inside `<document_a_excerpt>` and `<document_b_excerpt>` tags to mitigate prompt injection.
- **Sampling Limitations:** Documents exceeding `MAX_COMPARE_BATCHES` (`3` batches per PDF) use bounded representative sampling across opening, middle, and closing sections and flag `representative_sampling_used: true` so users know the comparison was sampled rather than exhaustive.
