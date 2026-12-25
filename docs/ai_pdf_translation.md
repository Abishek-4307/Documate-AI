# DocuMate AI — Phase 13: AI PDF Translation & Export (Tasks 1–3)

## 1. Overview

Phase 13 Tasks 1–3 implement the backend **AI PDF Translation Engine**, **Multi-language & Unicode Support**, and **Translated & Bilingual PDF Generation** for **DocuMate AI**. It reuses existing BYOK OpenAI-compatible credentials, JWT authentication, user-scoped document ownership, PyMuPDF + `Story`/`Archive` PDF rendering, Phase 10 OCR fallback, `LocalDocumentStorage`, and per-user AI rate limiting.

- **Status:** Phase 13 Tasks 1–3 Complete (Backend Translation Engine + Multilingual/Unicode Hardening + Translated PDF Export)
- **Router Prefix:** `/api/v1/ai-translation`
- **Core Modules:**
  - `backend/app/schemas/ai_translation.py`
  - `backend/app/services/ai_translation_service.py`
  - `backend/app/services/translated_pdf_service.py`
  - `backend/app/api/v1/ai_translation.py`
  - `backend/app/api/v1/router.py`
  - `backend/app/services/ocr_service.py` (added `nld` and `chi_tra` OCR language labels/aliases)

---

## 2. Endpoints

### `GET /api/v1/ai-translation/languages`

- **Authentication:** Required (JWT cookie or Bearer header)
- **BYOK Required:** No
- **Purpose:** Returns all 15 canonical languages (`code`, `english_name`, `native_name`, `script`, `script_family`, `bcp47_tag`, `direction`, `rtl`, `compact_script`, `ocr_code`, `ocr_installed`, `ocr_engines`, `ocr_note`), live server OCR readiness, tone profiles, and resource limits.

### `POST /api/v1/ai-translation/translate`

- **Authentication:** Required
- **BYOK Required:** Yes (resolved strictly via `AiChatService.resolve_user_ai_provider(current_user)`)
- **Request Fields:**
  - `document_id` (UUID, owned by authenticated user)
  - `source_language` (optional canonical code, alias, or `"auto"`)
  - `target_language` (required canonical code or alias, e.g. `"es"`, `"zh-CN"`, `"Français"`)
  - `page_range` (optional comma-separated 1-based range string, e.g. `"1-5, 8"`)
  - `ocr_language` (optional OCR code, e.g. `"eng"`, `"hin"`, `"eng+hin"`)
  - `tone` (`"formal" | "neutral" | "technical" | "legal" | "simplified"`, default `"neutral"`)
  - `glossary` (optional up to 50 `{ "source_term", "target_term" }` constraints)
  - `custom_instructions` (optional bounded string, max 500 chars)

### `POST /api/v1/ai-translation/generate-pdf`

- **Authentication:** Required
- **BYOK Required:** No (consumes validated translation results without spending additional AI tokens)
- **Status Code:** `201 Created`
- **Request Fields:**
  - `translation` (validated `TranslatePdfResponse`, 1–20 pages, at least one non-empty translated page, page numbers verified against stored PDF on disk)
  - `output_format` (`"translated_only" | "bilingual"`)
  - `page_size` (`"a4" | "letter"`)
  - `font_size` (`"compact" | "standard" | "large"`)
  - `include_page_references` (`bool`, default `true`)
  - `include_warnings_summary` (`bool`, default `true`)
  - `output_filename` (optional sanitized `.pdf` name)
- **Response & Download Workflow:** Persists a brand-new PDF document under `<storage_root>/<user_id>/<new_doc_id>.pdf` via `LocalDocumentStorage` and `DocumentRepository` (original source PDF remains completely untouched), returning `document` metadata (`id`, `original_filename`, `file_size`, `page_count`, `mime_type`), `fonts_used`, `layout_notes`, and `download_url` (`/api/v1/documents/{id}/download`).

---

## 3. Canonical Supported Languages (15)

| ISO Code | BCP 47 | English Name | Native Name | Script | Direction | OCR Code |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `en` | `en` | English | English | Latin | LTR | `eng` |
| `es` | `es` | Spanish | Español | Latin | LTR | `spa` |
| `fr` | `fr` | French | Français | Latin | LTR | `fra` |
| `de` | `de` | German | Deutsch | Latin | LTR | `deu` |
| `pt` | `pt` | Portuguese | Português | Latin | LTR | `por` |
| `it` | `it` | Italian | Italiano | Latin | LTR | `ita` |
| `nl` | `nl` | Dutch | Nederlands | Latin | LTR | `nld` |
| `ru` | `ru` | Russian | Русский | Cyrillic | LTR | `rus` |
| `ar` | `ar` | Arabic | العربية | Arabic | RTL | `ara` |
| `hi` | `hi` | Hindi | हिन्दी | Devanagari | LTR | `hin` |
| `ta` | `ta` | Tamil | தமிழ் | Tamil | LTR | `tam` |
| `zh-CN` | `zh-Hans` | Simplified Chinese | 简体中文 | Han (Simplified) | LTR | `chi_sim` |
| `zh-TW` | `zh-Hant` | Traditional Chinese | 繁體中文 | Han (Traditional) | LTR | `chi_tra` |
| `ja` | `ja` | Japanese | 日本語 | Japanese (Kanji, Hiragana, Katakana) | LTR | `jpn` |
| `ko` | `ko` | Korean | 한국어 | Hangul | LTR | `kor` |

---

## 4. Translated PDF Architecture, Fonts & Layout Limitations

- **Output Formats:**
  - **Translated Document (`translated_only`):** Metadata header block + clean translated pages retaining headings, bulleted/numbered lists, pipe-delimited tables, and `Original Page N` banners.
  - **Bilingual Document (`bilingual`):** Original text block followed cleanly by translated text block per source page with independent directional styling (`LTR` vs `RTL`).
- **Multilingual Unicode Font Strategy:** Uses `pymupdf.Story` + `pymupdf.Archive` discovering host Unicode TrueType/TTC fonts (`Arial`/`Segoe UI`/`NotoSans`/`DejaVuSans` for Latin & Cyrillic, `Tahoma`/`Arial`/`NotoSansArabic` for shaped Arabic RTL, `Nirmala.ttc`/`NotoSansDevanagari`/`NotoSansTamil` for Indic scripts, plus MuPDF `Droid Sans Fallback` for Simplified/Traditional Chinese, Japanese, and Korean).
  - *Honest Missing-Font Fail-Closed Check:* Base14 Helvetica does not support non-Latin scripts. If Arabic, Devanagari, or Tamil text is present and no suitable TrueType font exists on the host OS, PDF generation returns HTTP `422` rather than emitting corrupted glyphs or tofu boxes.
  - *PDF Text-Extraction Nuance:* Complex OpenType GSUB conjunct ligatures in Devanagari (`hi`) and Tamil (`ta`) render visually accurately on page rasters while PDF `get_text()` CMap reverse extraction may decompose multi-glyph conjuncts.
- **Known Layout Limitations:** Generated PDFs reconstruct clean, readable flowing typography preserving page boundaries and page references—scanned image page pixel layouts and multi-column desktop publishing grids are not reproduced verbatim.

---

## 5. Unicode Processing, Detection & Quality Safeguards

- **Unicode Normalization & Logical BiDi Order:** Applies `normalize_multilingual_text` (Unicode NFC, ZWNJ/ZWJ preservation, currency/math/URL/email preservation) and never manually reverses Arabic RTL strings; flags `U+FFFD` or unbalanced BiDi overrides.
- **Source Language Detection:** Combines Unicode script heuristics with AI confirmation on Latin, shared Devanagari (Hindi vs Marathi/Nepali/Sanskrit), Han (`zh-CN` vs `zh-TW`), mixed scripts, and short samples (`< 40` chars), never claiming false certainty.
- **OCR Capability Reporting:** RapidOCR supports English (`eng`) only; non-English scanned PDFs require host Tesseract OCR and matching `.traineddata` packs.
- **Quality & Security Checks:** Flags empty pages, suspiciously short ratios (`0.18` compact / `0.30` Latin-Cyrillic), missing paragraphs, target-script mismatches, identical untranslated pages, missing URLs/emails, and missed glossary terms; cleans up generated PDFs automatically on database persistence failures.


---

## 6. Translation Quality Controls (`TranslationQualityControls.jsx`)

- **Supported Tones (default: `neutral`):** `neutral`, `formal`, `technical`, `legal`, and `simplified`. Unsupported tones are rejected with HTTP `422`.
- **Glossary Format & Limits:** List of `{ "source_term": string, "target_term": string }` objects, max **50 terms** (`120` chars per term), NFC-normalized, case-insensitive duplicate source prevention, and Unicode-preserving input/display.
- **Custom Instructions:** Optional guidance capped at **500 characters** (`MAX_CUSTOM_INSTRUCTIONS_CHARS = 500`), isolated inside `<custom_instructions>` boundaries; internal delimiter tags are rejected (`422`). Style guidance cannot override prompt-injection security or completeness safeguards.
- **Built-in Safeguards vs UI Display Preferences:** Paragraph preservation, numbers/dates/currencies/identifiers, URL/email preservation, glossary verification, and prompt-injection guards remain **always active** on the backend. Frontend review preferences (`showUncertainPhrases`, `showUntranslatedSegments`) filter display panels cleanly in `SideBySideTranslationViewer` without claiming to alter backend translation fidelity.

---

## 7. Contextual and Thematic Document Analysis (Phase 13 Task 6)

- **Endpoint:** `POST /api/v1/ai-translation/contextual-analysis`
- **Authentication & BYOK:** Requires authenticated document owner (`DocumentRepository.get_by_id_for_user` -> `404` on inaccessible/cross-user documents), user-specific BYOK OpenAI key (`400` if missing), and enforces `ai_chat_rate_limiter` (`429`).
- **Request Fields (`ContextualAnalysisRequest`):**
  - `document_id` (UUID, required)
  - `analysis_language` (string, default `"en"`, resolved via the 15-language canonical registry)
  - `analysis_depth` (`"standard"` or `"detailed"`, default `"standard"`)
  - `page_start` / `page_end` (optional 1-based page bounds)
  - `ocr_language` (optional Tesseract/RapidOCR language code such as `"eng"`, `"hin"`, `"tam"`, `"eng+hin"`)
- **Analysis Capabilities:** Produces structured JSON covering overall summary, `document_purpose` (intent, communication purpose, context type, explicit vs inferred `background_context`), `section_relationships`, `key_arguments`, `conclusions`, `main_themes` & `secondary_themes` (with subthemes, supporting evidence, original-language `supporting_quotations`, `theme_connections`, and `thematic_progression`), `tone_and_style` & `intended_audience` (only inferred when supported), `assumptions` (explicit vs implicit), `evidence_gaps`, `contradictions`, `unanswered_questions`, `ambiguous_statements`, `rhetorical_signals`, `uncertainty_indicators`, and strictly validated `page_references`.
- **Multilingual, RTL, & OCR Handling:** Supports analysis output in any of the 15 canonical languages regardless of source document language while preserving original-language quotations in NFC logical order with script `direction` (`ltr`/`rtl`/`mixed`) metadata; falls back cleanly to OCR on scanned/image PDFs (`ocr_pages_count` reported) and exposes source-language detection uncertainty.
- **Execution Budgets & Security Guards:**
  - Maximum `40` analyzed pages per request (`MAX_CONTEXTUAL_ANALYSIS_PAGES = 40`): explicit requests spanning `> 40` pages are rejected (`422`); omitted page ranges on PDFs exceeding 40 pages automatically analyze pages `1–40` and mark `completeness_status = "partial"` with an explicit warning.
  - Sequential map-reduce kicks in automatically when extracted text exceeds `9,000` characters (`MAX_CONTEXTUAL_BATCH_CHARS = 9000`), capped at `10` sequential batches (`MAX_CONTEXTUAL_BATCHES = 10`) preserving section and theme continuity across `<previous_segment_context>` and `<map_digest>`.
  - PDF text is wrapped inside escaped `<document_page page="N">` passive boundaries to neutralize prompt injection; hallucinated out-of-range page citations are stripped with explicit warnings, and invalid AI JSON outputs return sanitized HTTP `503`.

---

## 8. Cross-language Document Analysis (Phase 13 Task 7)

- **Endpoint:** `POST /api/v1/ai-translation/cross-language-analysis`
- **Authentication, Ownership & BYOK:** Requires authenticated ownership across **every** selected document (`404` if any document belongs to another user or is missing), user-specific BYOK OpenAI key (`400` if unconfigured), and shared AI rate limiting (`429`). Original PDFs are never modified.
- **Request Schema (`CrossLanguageAnalysisRequest`):**
  - `document_ids`: `2` to `5` unique document UUIDs (`MIN_CROSS_LANGUAGE_DOCUMENTS = 2`, `MAX_CROSS_LANGUAGE_DOCUMENTS = 5`; duplicates rejected with `422`).
  - `analysis_language`: optional canonical language or alias from the 15-language registry (default `"en"`).
  - `analysis_depth`: `"standard"` (default) or `"detailed"`.
  - `page_ranges`: optional per-document `{document_id: {page_start, page_end}}` map validated against `document_ids` and `<= 25` pages per document (`MAX_CROSS_DOC_PAGES_PER_DOC = 25`).
  - `ocr_language`: optional OCR language specifier (`eng`, `hin`, `tam`, `eng+hin`, etc.).
  - `custom_instructions`: optional comparative focus guidance up to `500` chars (`MAX_CUSTOM_INSTRUCTIONS_CHARS = 500`), rejecting prompt boundary markup (`422`).
- **Response Structure (`CrossLanguageAnalysisResponse`):** Includes `metadata`, per-document `documents` telemetry (source language, extraction quality, RTL/mixed-direction flags, language-uncertainty notes), `detected_source_languages`, `extraction_quality_summary`, `overall_summary`, `shared_themes`, `unique_themes`, `similarities`, `differences` (categorized across `factual_claim`, `recommendation`, `conclusion`, `scope_emphasis`, `terminology`, `general`), `agreements`, `disagreements`, `potential_contradictions` (paired verbatim source quotes distinguishing `direct_contradiction` vs `scope_difference`/`context_difference`/`uncertain_tension`), `terminology_differences`, `missing_information`, `document_conclusions`, `combined_conclusions`, `supporting_quotations` (with optional glosses & script direction), validated `page_references`, `confidence_indicators`, `uncertainty_indicators`, `completeness_status`, and `processing_warnings`.
- **Long-Document Budgets & Processing Behavior:**
  - Direct cross-document comparison runs when combined extracted text is `<= 14,000` characters (`MAX_CROSS_DOC_DIRECT_CHARS`) and `<= 16` non-empty pages (`MAX_CROSS_DOC_DIRECT_PAGES`).
  - Larger collections automatically switch to bounded sequential per-document map-reduce (`<= 3` batches per document, `<= 10` total batches per request, `25` pages max per document) with explicit `partial` warnings whenever any document or segment exceeds budgets.
- **Error Handling & Known Limitations:**
  - Unreadable, blank, or encrypted PDFs reject cleanly (`400`) before LLM synthesis; unrecognized document IDs or out-of-range page citations returned by the AI model are stripped with warnings and `completeness_status = "partial"`; malformed AI JSON returns sanitized HTTP `503`.
  - Non-English scanned PDFs depend on host Tesseract `.traineddata` packs (`eng` RapidOCR built-in), and omitted page ranges on PDFs exceeding `25` pages analyze only the first `25` pages per document cleanly.

---

## 9. Translation History & Preferences (Phase 13 Task 8)

- **History & Preference Endpoints:**
  - `GET /api/v1/ai-translation/history/preferences` — Returns `{ history_enabled, retention_note, updated_at }` (default enabled = `true`).
  - `PUT /api/v1/ai-translation/history/preferences` — Enables or disables **future** history recording (`{ history_enabled: bool }`) without automatically deleting existing records.
  - `GET /api/v1/ai-translation/history` — Returns bounded summary items (`page`, `page_size` up to `50`, `operation_type`, `document_id`, `sort_order=desc|asc`).
  - `GET /api/v1/ai-translation/history/{history_id}` — Restores full saved `result` without rerunning AI calls and validates live document ownership/availability.
  - `DELETE /api/v1/ai-translation/history/{history_id}` & `DELETE /api/v1/ai-translation/history` — Delete one record or clear all owned history records without deleting PDFs in `/documents`.
- **Database Model & Migration (`20261225_0005`):**
  - `translation_history_preferences`: per-user unique opt-in/out flag (`history_enabled`) cascading on user deletion.
  - `translation_history_records`: tracks `operation_type` (`translation`, `translated_pdf`, `contextual_analysis`, `cross_language_analysis`), `document_id` / `translated_document_id` (`ondelete="SET NULL"`), multi-doc `document_ids` JSON array, language metadata, sanitized `settings_payload`, bounded `result_payload` (`<= 1.5 MB`), `status` (`completed`, `partial`, `failed`), and sanitized `error_message`.
  - Pending Alembic migration `backend/alembic/versions/20261225_0005_create_translation_history_tables.py` (`down_revision = "20261219_0004"`) must be approved and applied before persisting history against live PostgreSQL.
- **Privacy, Retention & Stale-Link Handling:**
  - Never stores BYOK API keys, passwords, raw custom instruction text, or cross-user access failures (`404`/`401`). Secret-like patterns in error summaries are redacted cleanly.
  - Disabling history never disables translation or analysis functionality; existing saved records remain accessible until explicitly deleted.
  - Deleting a source PDF or generated translated PDF preserves the saved history entry while clearing stale links (`source_document_available = false`, `translated_document_available = false`, `download_url = null`, and explicit `availability_warnings`).
