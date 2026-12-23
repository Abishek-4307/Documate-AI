# DocuMate AI — Phase 12 Task 7: AI Action Items & Deadline Extraction Guide

## 1. Overview
**Action Items & Deadlines** (`/tools/action-items`) extracts explicit obligations, deadlines, responsible people or organizations, recurring commitments, and follow-up requirements from user-owned digital and scanned PDFs (reusing PyMuPDF text extraction and Phase 10 RapidOCR fallback).

---

## 2. Supported Categories & Classifications
- **Action Items (`action_items`):** Tasks, submissions, payments, approvals, and document prep tagged with:
  - **Priority:** `HIGH`, `MEDIUM`, `LOW`, `UNSPECIFIED` (derived strictly from explicit urgency/consequences).
  - **Status:** `PENDING`, `COMPLETED`, `IN_PROGRESS`, `NOT_SPECIFIED` (assigned only when supported).
  - **Obligation Type:** `MANDATORY`, `RECOMMENDED`, `CONDITIONAL`.
  - **Deadline Type:** `EXPLICIT_DATE`, `RELATIVE_DATE`, `RECURRING`, `NO_DEADLINE`.
  - **Assigned Owner (`assigned_to`):** Explicitly named person, team, or organization (`null` if unstated).
- **Deadlines Schedule (`upcoming_deadlines`):** Consolidated due dates preserving exact wording, optional normalized ISO dates (`YYYY-MM-DD`), explicit timezones (`EST`, `UTC`, etc.), and `temporal_relation` (`UPCOMING`, `PAST`, `UNDETERMINED` computed strictly against a document-established `reference_date`).
- **Recurring Actions (`recurring_actions`):** Repeating obligations and schedules (`cadence`).
- **Follow-Up Requirements (`follow_up_requirements`):** Categorized into `DOCUMENT_SUBMISSION`, `PAYMENT`, `APPROVAL`, `CONTACT`, `MEETING`, `CONDITION`, `OTHER`.

---

## 3. Date Normalization Rules
1. Preserves original `deadline_text` verbatim (`On or before 15 January 2027`, `Within 30 days`, `04/05/2027`).
2. Normalizes `deadline` to `YYYY-MM-DD` **only** for unambiguous `EXPLICIT_DATE` values (`2027-01-15`, `15 January 2027`, `15/01/2027`, `01/15/2027`).
3. Sets `deadline: null` whenever normalization is ambiguous (`04/05/2027`), relative (`Within 30 days`), or recurring (`Monthly`).
4. Never uses the current system clock as the document reference date and never treats document creation dates as deadlines.
5. Preserves explicit timezones (`deadline_timezone`) when present in deadline wording.

---

## 4. Authenticated API Endpoint

### `POST /api/v1/ai-intelligence/extract-action-items`
- **Authentication & BYOK:** Requires `get_current_user` (`401`) and `AiChatService.resolve_user_ai_provider(current_user)` (`400` if key unconfigured; rejects untrusted request fields via `extra="forbid"`).
- **Ownership & Rate Limiting:** Enforces `DocumentRepository.get_by_id_for_user` (`404` on foreign PDFs) and shares `AiChatRateLimiter` (`429`).

#### Request Body
```json
{
  "document_id": "11111111-2222-3333-4444-555555555555"
}
```

#### Response Structure (`ExtractActionItemsResponse`)
```json
{
  "document_id": "uuid",
  "document_filename": "example.pdf",
  "reference_date": "2027-01-01",
  "action_items": [
    {
      "id": "action-1",
      "title": "Submit application",
      "description": "Submit the completed application form.",
      "assigned_to": "Applicant",
      "priority": "HIGH",
      "status": "PENDING",
      "obligation_type": "MANDATORY",
      "deadline": "2027-01-15",
      "deadline_text": "On or before 15 January 2027",
      "deadline_timezone": "EST",
      "deadline_type": "EXPLICIT_DATE",
      "source_page_references": [2],
      "supporting_text": "The application must be submitted by 15 January 2027.",
      "certainty": "EXPLICIT"
    }
  ],
  "upcoming_deadlines": [],
  "recurring_actions": [],
  "follow_up_requirements": [],
  "important_notes": [],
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

## 5. Security & Known Limitations
- Document text wraps inside `<document_excerpt>` untrusted-data boundaries; malformed AI payloads fail cleanly with HTTP `502`; out-of-range `source_page_references` are stripped; API keys and PDF contents are never logged.
- Multi-section PDFs exceeding `6` bounded batches (`MAX_ACTION_BATCHES`) use evenly spaced representative sampling (`representative_sampling_used: true`), which may omit isolated interior pages.
