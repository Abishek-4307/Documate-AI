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
