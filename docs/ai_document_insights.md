# DocuMate AI — Phase 12 Task 6: AI Important Points & Insights Guide

## 1. Overview
**AI Important Points & Insights** (`/tools/pdf-insights`) analyzes user-owned digital and scanned PDFs (reusing PyMuPDF text extraction + Phase 10 RapidOCR fallback) to surface prioritized findings across seven analytical lenses without fabricating unsupported points or providing definitive professional advice.

---

## 2. Supported Insight Categories
1. **Overall Insight (`overall_insight`):** Concise synthesis of what the document communicates and why its core points matter.
2. **Key Takeaways (`key_takeaways`):** Essential facts, primary findings, and main conclusions.
3. **Critical Observations (`critical_observations`):** Unusual clauses, significant variances, contradictions, conditions, or missing details.
4. **Risks & Concerns (`risks_and_concerns`):** Financial, legal, operational, or compliance risks explicitly grounded in the text. *(Informational observations only — not legal, medical, or financial advice.)*
5. **Strengths (`strengths`):** Favorable terms, achievements, advantages, and strong supporting metrics.
6. **Weaknesses (`weaknesses`):** Gaps, limitations, negative findings, and areas requiring attention.
7. **Opportunities (`opportunities`):** Improvement areas, potential benefits, and next steps supported by the document.
8. **Important Numbers & Figures (`important_figures`):** Key amounts, percentages, dates, and thresholds contextualized with page citations.

Each insight tracks `importance` (`high`, `medium`, `low`), `basis` (`evidence` vs `interpretation`), and verified `page_references`.

---

## 3. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/extract-insights`
- **Authentication:** Required (`get_current_user`).
- **BYOK Requirement:** Reuses `AiChatService.resolve_user_ai_provider(current_user)` (`400` before provider calls when missing; rejects extra `api_key` body fields via `extra="forbid"`).
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on inaccessible PDFs) and shares `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`ExtractInsightsResponse`)
```json
{
  "document_id": "uuid",
  "document_filename": "example.pdf",
  "overall_insight": "Concise synthesis of the document.",
  "key_takeaways": [
    {
      "title": "Main finding",
      "description": "Grounded explanation of the finding.",
      "importance": "high",
      "basis": "evidence",
      "page_references": [1, 2]
    }
  ],
  "critical_observations": [],
  "risks_and_concerns": [],
  "strengths": [],
  "weaknesses": [],
  "opportunities": [],
  "important_figures": [
    {
      "label": "Operating Margin",
      "value": "+4.5%",
      "context": "Year-over-year Q4 gain",
      "importance": "high",
      "page_references": [1]
    }
  ],
  "insufficient_information": false,
  "total_pages": 10,
  "digital_pages_count": 10,
  "ocr_pages_count": 0,
  "chunks_processed": 5,
  "representative_sampling_used": false,
  "model_used": "gpt-4o-mini"
}
```

---

## 4. Security & Grounding Controls
- **Untrusted Data Framing:** All PDF text wraps inside `<document_excerpt>` tags with explicit prompt instructions ignoring embedded instructions.
- **Strict Validation & Deduplication:** Non-JSON or malformed provider payloads raise HTTP `502`; out-of-range `page_references` are stripped; duplicate insight titles are deduplicated; unsupported categories return `[]` rather than fabricated points.
- **No Sensitive Logging:** Extracted PDF contents and user OpenAI keys are never emitted in logs.

---

## 5. Known Limitations
- Multi-section documents exceeding `6` bounded batches (`MAX_INSIGHTS_BATCHES`) use evenly spaced representative sampling (`representative_sampling_used: true`), which may omit isolated interior pages.
- Outputs reflect document evidence only and do not constitute formal legal, medical, or financial counsel.
