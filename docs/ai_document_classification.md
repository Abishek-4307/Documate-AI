# DocuMate AI — Phase 12 Task 5: AI Document Classification Guide

## 1. Overview
**AI Document Classification** (`/tools/classify-pdf`) analyzes uploaded PDF content, headings, terminology, and layout (with automatic Phase 10 RapidOCR fallback on scanned pages) to categorize user-owned PDFs into structured document classes—without relying on the filename alone or forcing low-evidence documents into inaccurate categories.

---

## 2. Supported Categories & Example Subcategories
1. `FINANCIAL` — Invoice, Receipt, Bank statement, Financial statement, Tax document, Payment confirmation, Purchase order, Credit note, Debit note, Financial report.
2. `LEGAL` — Contract, Agreement, Affidavit, Legal notice, Court document, Power of attorney, Deed, Regulatory document.
3. `PERSONAL` — Identity document, Address proof, Personal certificate, Personal letter, Application form.
4. `EDUCATIONAL` — Academic certificate, Mark sheet, Transcript, Degree certificate, Research paper, Academic report, Admission document.
5. `EMPLOYMENT` — Resume, CV, Offer letter, Appointment letter, Experience certificate, Salary slip, Employment agreement.
6. `BUSINESS` — Business proposal, Business report, Project report, Meeting minutes, Business letter, Company profile, Purchase order.
7. `MEDICAL` — Medical report, Prescription, Laboratory report, Medical certificate, Discharge summary, Health insurance document.
8. `GOVERNMENT` — Government certificate, Application, License, Permit, Registration document, Official notice.
9. `TECHNICAL` — Technical manual, Specification sheet, Engineering report, User guide, Technical research.
10. `OTHER` — Uncategorized document, Mixed document, Unknown document type.

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/classify-document`
- **Authentication:** Required (`get_current_user`).
- **BYOK Requirement:** Reuses `AiChatService.resolve_user_ai_provider(current_user)` to decrypt the user's own OpenAI API key (`400` if unconfigured before provider calls; rejects untrusted `api_key` body fields via `extra="forbid"`).
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on foreign PDFs) and shares `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`ClassifyDocumentResponse`)
```json
{
  "document_id": "uuid",
  "document_filename": "example.pdf",
  "primary_category": "FINANCIAL",
  "document_type": "Invoice",
  "subcategory": "Sales Invoice",
  "confidence": 0.94,
  "confidence_band": "high",
  "is_mixed_document": false,
  "alternative_categories": [
    {
      "category": "BUSINESS",
      "document_type": "Purchase order",
      "subcategory": null,
      "confidence": 0.31,
      "reason": "References buyer purchase order number"
    }
  ],
  "classification_reason": "The document contains invoice number, itemized charges, tax, and payment information.",
  "key_indicators": ["Invoice number", "Total amount", "Payment due date"],
  "page_references": [
    {
      "page_number": 1,
      "source_type": "digital_text",
      "note": "Invoice heading and financial details"
    }
  ],
  "insufficient_information": false,
  "total_pages": 3,
  "digital_pages_count": 3,
  "ocr_pages_count": 0,
  "chunks_processed": 2,
  "representative_sampling_used": false,
  "model_used": "gpt-4o-mini"
}
```

---

## 4. Confidence Calibration, Mixed & Large Documents
- **Confidence Bands (`0.0`–`1.0`):** `high` (`>= 0.80`), `medium` (`0.50`–`0.79`), `low` (`< 0.50`).
- **Insufficient Evidence:** Sets `insufficient_information: true`, assigns `primary_category: "OTHER"`, caps confidence at `<= 0.35`, and clears `page_references`.
- **Mixed Documents:** Sets `is_mixed_document: true` and lists contributing categories in `alternative_categories`.
- **Large Documents:** Uses bounded representative sampling (`MAX_CLASSIFY_BATCHES = 4`) across opening pages and later sections to detect multi-section or mixed documents within bounded token limits.
- **Prompt & Citation Hygiene:** Wraps document text inside `<document_excerpt>` untrusted-data boundaries, validates AI JSON strictly (`502` on malformed output), and strips out-of-range page citations.

---

## 5. Known Limitations
- Multi-section documents exceeding 4 bounded batches use evenly sampled representative sections (`representative_sampling_used: true`), which may omit isolated un-sampled interior pages.
- Extremely brief or noisy scans may fall below threshold and return `OTHER` / `insufficient_information: true` intentionally instead of guessing.
