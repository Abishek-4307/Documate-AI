# DocuMate AI

> **Your Complete PDF Toolkit, Powered by AI.**

## 1. Project Introduction

**DocuMate AI** is a personal-use, AI-powered PDF workspace and document toolkit. It combines core document utilities (merging, splitting, compressing, converting, editing existing PDF text/images/pages, security/encryption, redaction, signing, and OCR) with AI capabilities (grounded PDF chat, summarization, key information extraction, NER, tables, classification, insights, action items, document comparison, structured reports, and multi-language translation) using each user's own **Bring Your Own Key (BYOK)** OpenAI API credentials.

There are no subscription plans, pricing tiers, payment gateways, or upgrade gates; every authenticated user has full access to all document and AI tools in their personal workspace.

---

## 2. Project Objectives

- Provide a clean, scalable monorepo separating the web client, REST API, AI engine, and background workers.
- Establish a secure, environment-driven configuration system with strict separation between development and production settings.
- Prepare SQLAlchemy + Alembic database infrastructure compatible with both local PostgreSQL and managed Supabase PostgreSQL.
- Verify reliable frontend-to-backend communication via Axios and CORS before introducing business features.

---

## 3. Core Capabilities

- **Core PDF Utilities:** Upload, manage, merge, split, organize, rotate, extract, remove pages, add page numbers, compress, convert, watermark, and edit existing PDF text, images, and pages.
- **PDF Security:** Password protection (AES-256), unlocking, metadata management, permanent redaction, and PKCS#12 cryptographic signatures and verification.
- **Document Scanning & OCR:** Searchable PDF generation and multi-language text extraction from scanned documents and images.
- **AI Document Intelligence (BYOK OpenAI Key):**
  - AI-powered PDF chat with grounded page citations.
  - AI summarization, key information extraction, NER, table extraction, and classification.
  - AI insights, action items, document comparison, and structured multi-format reports.
  - Multi-language PDF translation, contextual/thematic analysis, cross-language comparison, and translation history.
- **User Experience:** Account registration and login, personal document library, and user-managed BYOK AI API key settings (`/settings/ai` and `/profile`).

---

## 4. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React.js, Vite, JavaScript, Tailwind CSS, React Router, Axios, Lucide React |
| **Backend** | Python, FastAPI, Uvicorn, SQLAlchemy, Pydantic, Pydantic Settings, Alembic |
| **Database** | PostgreSQL (Local PostgreSQL & Supabase PostgreSQL compatible) |
| **Security (Foundation)** | Environment-based configuration, CORS middleware, Passlib + bcrypt, PyJWT |
| **Deployment Targets** | Vercel (Frontend), Render (Backend), Supabase (Managed PostgreSQL) |

---

## 5. Project Architecture

DocuMate AI follows a layered monorepo architecture:

- **`frontend/`**: Single-page React application built with Vite and Tailwind CSS. Communicates with the backend exclusively through a centralized Axios client (`src/services/api.js`) configured via `VITE_API_BASE_URL`.
- **`backend/`**: Modular FastAPI service following a clean separation of concerns:
  - `app/api/v1/` — Versioned HTTP route handlers.
  - `app/core/` — Configuration, logging, SQLAlchemy engine/session management, and global exception handling.
  - `app/schemas/` — Pydantic request/response contracts.
  - `app/models/`, `app/repositories/`, `app/services/`, `app/middleware/`, `app/utils/` — Prepared layers for upcoming phases.
  - `alembic/` — Database schema migration framework.
- **`ai_engine/`**: Dedicated package boundaries for future AI pipelines (chat, embeddings, summarization, translation, analysis).
- **`workers/`**: Dedicated package for future asynchronous background jobs (OCR, heavy PDF processing, embeddings).
- **`docs/`**: Architecture notes and phase documentation.

---

## 6. Directory Structure

```text
DocuMate-AI/
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   ├── context/
│   │   ├── hooks/
│   │   ├── layouts/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── utils/
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── backend/
│   ├── alembic/
│   │   ├── versions/
│   │   ├── env.py
│   │   └── script.py.mako
│   ├── app/
│   │   ├── api/
│   │   │   └── v1/
│   │   ├── core/
│   │   ├── middleware/
│   │   ├── models/
│   │   ├── repositories/
│   │   ├── schemas/
│   │   ├── services/
│   │   └── utils/
│   ├── tests/
│   ├── .env.example
│   ├── alembic.ini
│   ├── main.py
│   └── requirements.txt
├── ai_engine/
│   ├── document_analysis/
│   ├── document_chat/
│   ├── embeddings/
│   ├── summarization/
│   └── translation/
├── workers/
├── docs/
├── .gitignore
└── README.md
```

---

## 7. Prerequisites

- **Node.js** (v18+ or v20+ LTS recommended) and **npm**
- **Python** (3.11 or 3.12 recommended)
- **PostgreSQL** (local PostgreSQL instance or a Supabase PostgreSQL project)
- **Git** and **VS Code**

---

## 8. Installation Instructions

Clone the repository and navigate into the project directory using Windows PowerShell:

```powershell
git clone <repository-url>
cd "Documated AI"
```

---

## 9. Frontend Setup

```powershell
cd frontend
Copy-Item .env.example .env
npm install
```

---

## 10. Backend Setup

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
```

---

## 11. Database Configuration

DocuMate AI supports both **Local PostgreSQL** and **Supabase PostgreSQL** via `DATABASE_URL` in `backend/.env`.

### Local PostgreSQL Example

```env
DATABASE_URL=postgresql://postgres:your_password@localhost:5432/documate_ai
```

### Supabase PostgreSQL Example

```env
DATABASE_URL=postgresql://postgres.<project-ref>:your_password@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
```

> **Note:** Both `postgres://` and `postgresql://` connection strings are automatically normalized by the backend configuration. In Phase 1, no application tables or destructive migrations are created yet; Alembic is initialized and configured to read `DATABASE_URL` dynamically.

---

## 12. Environment Configuration

### Frontend (`frontend/.env`)

```env
VITE_API_BASE_URL=http://localhost:8000/api/v1
```

### Backend (`backend/.env`)

```env
APP_NAME=DocuMate AI
ENVIRONMENT=development
DATABASE_URL=
SECRET_KEY=replace-with-a-secure-random-secret-key
ALLOWED_ORIGINS=http://localhost:5173
```

Never commit `.env` files or expose backend secrets in frontend code. Only `.env.example` templates are tracked in Git.

---

## 13. Running Frontend

From the `frontend/` directory in PowerShell:

```powershell
npm run dev
```

The Vite development server starts at `http://localhost:5173`.

---

## 14. Running Backend

From the `backend/` directory (with `.venv` activated) in PowerShell:

```powershell
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

The FastAPI server starts at `http://127.0.0.1:8000`.

### Running Backend Tests

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

---

## 15. API Documentation

When `ENVIRONMENT` is set to `development` or `staging`, interactive OpenAPI documentation is available at:

- **Swagger UI:** `http://127.0.0.1:8000/docs`
- **ReDoc:** `http://127.0.0.1:8000/redoc`

### Phase 1 Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Root status confirmation (`{"message": "DocuMate AI Backend is Running"}`) |
| `GET` | `/api/v1/health` | Live health check verifying backend availability, database connectivity (`SELECT 1`), and environment |

---

## 16. Development Roadmap

- **Phase 1 (Completed):** Monorepo architecture, React + Vite + Tailwind setup, FastAPI core, PostgreSQL/Supabase connection & Alembic setup, Axios integration, and documentation.
- **Phase 2 (Planned):** Core PDF tools (merge, split, compress, convert, edit, security).
- **Phase 3 (Planned):** User authentication (JWT + password hashing), dashboards, and document storage.
- **Phase 4 (Planned):** OCR pipeline and background task workers.
- **Phase 5 (Planned):** AI Engine (PDF chat, summarization, translation, notes/question generation, document analysis).

---

## 17. Deployment Overview

- **Frontend (Vercel):** Deploy the `frontend/` directory as a Vite project (`npm run build` outputting `dist/`), setting `VITE_API_BASE_URL` to the production Render API URL.
- **Backend (Render):** Deploy the `backend/` directory as a Python Web Service running `uvicorn main:app --host 0.0.0.0 --port $PORT`, with `ENVIRONMENT=production`, `DATABASE_URL` pointing to Supabase PostgreSQL, a strong `SECRET_KEY`, and `ALLOWED_ORIGINS` set to the Vercel frontend origin.

---

## 18. OCR & Document Scanning (Phase 10)

- **Default CPU Engine:** `rapidocr-onnxruntime==1.4.4` (English OCR with zero external OS binaries).
- **Optional Multi-Language Engine:** `pytesseract==0.3.13` with host `tesseract-ocr` 5.x binary and `.traineddata` language packs (`eng`, `hin`, `tam`, combined `eng+hin`).
- **Workspaces:** `/tools/ocr-pdf`, `/tools/searchable-pdf`, and `/tools/image-to-text`.
- **Full Documentation:** See [docs/ocr.md](docs/ocr.md) for binary installation, language packs, environment variables, API contracts, and deployment limits.

---

## 19. AI PDF Chat (Phase 11 — BYOK)

- **Bring Your Own Key (BYOK):** Users configure and manage their own personal OpenAI API keys at `/settings/ai` or on `/profile`; keys are Fernet-encrypted on the backend via `AI_ENCRYPTION_KEY`, stored per user in `user_ai_configs`, and never depend on a shared personal key.
- **LLM & Embeddings:** Async OpenAI-compatible provider abstraction (`gpt-4o-mini` + `text-embedding-3-small` by default, configurable via `AI_PROVIDER`, `AI_BASE_URL`, `AI_LLM_MODEL`, and `AI_EMBEDDING_MODEL`).
- **Extraction & Vector Storage:** Page-by-page PyMuPDF extraction with automatic Phase 10 OCR fallback for scanned pages, persistent PostgreSQL-compatible chunk/embedding storage (`document_chunks`, `document_index_statuses`), SHA-256 deduplication, and semantic cosine retrieval.
- **Chat History & Citations:** Multi-session persistent conversations (`chat_sessions`, `chat_messages`), prompt-injection defenses, verified page citations (`Page N`), and clickable source page previews at `/tools/chat-with-pdf`.
- **Full Documentation:** See [docs/ai_pdf_chat.md](docs/ai_pdf_chat.md) for BYOK architecture, Fernet key generation, migrations `20261219_0003` / `20261219_0004`, API endpoints, and limitations.

---

## 20. AI PDF Summarization (Phase 12 — Task 1)

- **Grounded Summaries (`POST /api/v1/ai-intelligence/summarize`):** Generates structured summaries (`overview`, `executive_summary`, `main_topics`, `important_points`, `key_findings`, `important_dates_and_figures`, `conclusions`, and verified `page_references`) in `short`, `medium`, or `detailed` depth.
- **BYOK & OCR Reuse:** Uses the authenticated user's configured BYOK OpenAI key, PyMuPDF text extraction with automatic Phase 10 OCR fallback on scanned pages, map-reduce synthesis for large PDFs, and prompt-injection guardrails.
- **Workspace:** `/tools/ai-pdf-summarizer` with summary depth selection, BYOK readiness checks, and clickable page preview modals.
- **Full Documentation:** See [docs/ai_pdf_summarizer.md](docs/ai_pdf_summarizer.md) for request/response schemas and known limitations.

---

## 21. AI Key Information Extraction (Phase 12 — Task 2)

- **Structured Extraction (`POST /api/v1/ai-intelligence/extract-information`):** Extracts `document_details`, `people_and_organizations`, `important_dates`, `financial_information`, `contact_information`, and `other_important_details` with explicit-vs-inferred certainty tracking and verified page references.
- **Map-Reduce Merging, BYOK & OCR Reuse:** Reuses per-user BYOK OpenAI keys, PyMuPDF + Phase 10 OCR fallback, bounded multi-batch deduplication, and strict JSON validation.
- **Workspace:** `/tools/extract-pdf-information` with structured cards, clickable page previews, Copy Text, and Download JSON export.
- **Full Documentation:** See [docs/ai_key_information_extraction.md](docs/ai_key_information_extraction.md).

---

## 22. Named Entity Recognition (Phase 12 — Task 3)

- **Categorized NER (`POST /api/v1/ai-intelligence/recognize-entities`):** Identifies `PERSON`, `ORGANIZATION`, `LOCATION`, `DATE_TIME`, `FINANCIAL`, `CONTACT`, `IDENTIFIER`, and `OTHER` entities with exact surface text, normalized values, context snippets, certainty (`explicit` / `inferred`), `extraction_source` (`digital_text` / `ocr` / `mixed`), and deduplicated multi-page references.
- **Workspace:** `/tools/recognize-pdf-entities` featuring category tabs, entity counts, clickable page previews (`CitedPagePreviewModal`), Copy Entities, and Download JSON export.
- **Full Documentation:** See [docs/ai_named_entity_recognition.md](docs/ai_named_entity_recognition.md).

## 23. Table & Structured Data Extraction (Phase 12 — Task 4)

- **Hybrid Table Extraction (`POST /api/v1/ai-intelligence/extract-tables`):** Runs deterministic PyMuPDF `page.find_tables()` extraction first on digital pages (requiring zero AI calls when tables have clean grids), with automatic RapidOCR fallback on scanned pages and BYOK AI structuring for borderless or ambiguous layouts.
- **Multi-Page & Exports:** Merges consecutive multi-page continuations, preserves formatted cell strings verbatim, and provides per-table RFC 4180 CSV download, JSON download, Copy Table / Copy All Tables, and clickable page previews in `/tools/extract-pdf-tables`.
- **Full Documentation:** See [docs/ai_table_extraction.md](docs/ai_table_extraction.md).

## 24. AI Document Classification (Phase 12 — Task 5)

- **Content-Grounded Classification (`POST /api/v1/ai-intelligence/classify-document`):** Classifies digital and OCR-scanned PDFs across 10 core domains (`FINANCIAL`, `LEGAL`, `PERSONAL`, `EDUCATIONAL`, `EMPLOYMENT`, `BUSINESS`, `MEDICAL`, `GOVERNMENT`, `TECHNICAL`, `OTHER`) using actual document evidence, calibrated confidence scores, alternative/mixed-document categories, and verified page citations via BYOK OpenAI credentials.
- **Workspace & Export:** `/tools/classify-pdf` featuring category badges, confidence bars, supporting indicators, alternative classifications, clickable page previews (`CitedPagePreviewModal`), Copy Report, and Download JSON export.
- **Full Documentation:** See [docs/ai_document_classification.md](docs/ai_document_classification.md).

## 25. AI Important Points & Insights (Phase 12 — Task 6)

- **Multi-Lens Insight Analysis (`POST /api/v1/ai-intelligence/extract-insights`):** Extracts `overall_insight`, `key_takeaways`, `critical_observations`, `risks_and_concerns`, `strengths`, `weaknesses`, `opportunities`, and `important_figures` with `high`/`medium`/`low` importance, `evidence`/`interpretation` basis tags, deduplication, and verified page citations via BYOK OpenAI credentials.
- **Workspace & Export:** `/tools/pdf-insights` featuring prioritized category cards, clickable PDF page previews (`CitedPagePreviewModal`), Copy Report, and Download JSON export.
- **Full Documentation:** See [docs/ai_document_insights.md](docs/ai_document_insights.md).

## 26. AI Action Items & Deadline Extraction (Phase 12 — Task 7)

- **Task & Deadline Engine (`POST /api/v1/ai-intelligence/extract-action-items`):** Identifies action items, assigned persons/organizations, priorities (`HIGH`/`MEDIUM`/`LOW`/`UNSPECIFIED`), statuses, obligation types (`MANDATORY`/`RECOMMENDED`/`CONDITIONAL`), recurring obligations, follow-ups, and strict calendar date normalization (`YYYY-MM-DD` only when unambiguous; `null` for relative/ambiguous dates).
- **Workspace & Export:** `/tools/action-items` with deadline schedule cards, priority/status/type badges, clickable PDF page previews (`CitedPagePreviewModal`), Copy Report, and Download JSON export.
- **Full Documentation:** See [docs/ai_action_items.md](docs/ai_action_items.md).

## 27. AI Document Comparison (Phase 12 — Task 8)

- **Deterministic + Semantic Comparison (`POST /api/v1/ai-intelligence/compare-documents`):** Compares two user-owned PDFs (`Document A` vs `Document B`) across `CONTENT`, `FINANCIAL`, `DATE_DEADLINE`, `ENTITY`, and `STRUCTURAL` dimensions—classifying `ADDED`, `REMOVED`, `MODIFIED`, `UNCHANGED`, and `CONFLICTING` items with sensitive-ID masking, per-document page citations, and OCR fallback via BYOK OpenAI credentials.
- **Workspace & Export:** `/tools/compare-pdfs` with dual PDF selectors (identical-selection guard), side-by-side values, category groups, dual-document page previews (`CitedPagePreviewModal`), Copy Report, and `<docA>_vs_<docB>_comparison.json` export.
- **Full Documentation:** See [docs/ai_document_comparison.md](docs/ai_document_comparison.md).

## 28. AI Structured Reports & Multi-Format Export (Phase 12 — Task 9)

- **Customizable Reports (`POST /api/v1/ai-intelligence/generate-report` & `POST /api/v1/ai-intelligence/export-report`):** Generates 7 report types (`EXECUTIVE_SUMMARY`, `DETAILED_DOCUMENT_ANALYSIS`, `FINANCIAL_REPORT`, `LEGAL_DOCUMENT_REPORT`, `ACTION_ITEMS_REPORT`, `DOCUMENT_REVIEW_REPORT`, `CUSTOM_REPORT`) with per-section toggles, optional focus instructions, sensitive-ID masking, and verified page citations via BYOK OpenAI credentials.
- **Workspace & Exports:** `/tools/structured-report` supporting live preview, `Copy Report`, and clean **JSON**, **TXT**, **CSV** (with formula-injection protection), and Unicode **PDF** exports.
- **Full Documentation:** See [docs/ai_structured_reports.md](docs/ai_structured_reports.md).

## 29. Advanced PDF Editor (Steps 1–6)

- **Unified Workspace (`/tools/edit-pdf`):** Four integrated modes:
  1. **Add Overlays & Drawings:** Non-destructive Phase 8 overlays plus verified bundled TrueType fonts (`Liberation Sans`/`Serif`/`Mono`, `Noto Sans`) with bold, italic, underline, alignment, line spacing, and RTL/LTR direction.
  2. **Edit Existing Text:** `pdfjs-dist` interactive text-layer selection, target resolution, and genuine PyMuPDF redaction-based text replacement and permanent deletion (`delete_text`), preserving fonts/styles, images, and vector graphics.
  3. **Edit Images:** Per-placement extraction, PNG/JPEG/WebP insertion, interactive drag move & handle resize, clip/permanent crop, rotation, isolated/shared replacement, and targeted deletion.
  4. **Manage Pages:** Batched PDF.js page thumbnails, multi-page selection, drag-and-drop reordering, blank/foreign PDF insertion, deletion, rotation, duplication, extraction, splitting, and merging.
- **Undo/Redo:** Overlay mode supports per-operation Undo/Redo; saved-document modes support lightweight saved-revision `Undo Edit` / `Redo Edit` without retaining large PDF byte arrays.
- **Full Documentation:** See [docs/advanced_pdf_editor.md](docs/advanced_pdf_editor.md) for architecture, font embedding permissions, undo/redo scope, security limits, and known PDF compatibility limitations.

## 30. Multi-Document Research, Deep Reasoning & PDF Report Synthesis (Phase 14 — Tasks 2, 3 & 4)

- **Multi-PDF Research Workspaces (`/api/v1/ai-research`):** Create and manage persistent research sessions across **2–10** owned PDFs (`research_sessions`, `research_session_documents`, `research_messages` in migration `20261227_0006`).
- **Standard RAG & Deep Multi-Step Reasoning:** Supports `reasoning_mode="standard"` and `reasoning_mode="deep"` (`MultiStepReasoningEngine` with question decomposition, acyclic step planning, iterative/adaptive balanced retrieval, conflict & gap evaluation, cross-document synthesis, and bounded execution limits in `Settings`), reusing Phase 11 `DocumentChunk` vectors, OCR fallback, `AiChatService.resolve_user_ai_provider` BYOK credentials, and `ai_chat_rate_limiter`.
- **AI Document Synthesis & Searchable PDF Generator (`/sessions/{id}/reports`):** Plans, collects multi-document evidence, validates numbered `[N]` citations, renders searchable Unicode/RTL PDFs using verified `FontRegistryService` fonts across 5 templates (`executive`, `comprehensive_research`, `comparison`, `technical`, `academic`), and persists generated PDFs cleanly into the user's Document Library without touching source PDFs.
- **Lifecycle-Safe Citations:** Validates citations strictly against retrieved DB chunks; detaching a PDF preserves session/messages, and permanently deleting a PDF scrubs `excerpt` (`null`) and `preview_available` (`false`) at read time.
- **Full Documentation:** See [docs/ai_multi_document_research.md](docs/ai_multi_document_research.md) for schema, endpoints, reasoning pipeline, PDF templates, limits, and known limitations.

## 31. AI Workflow Automation Engine (Phase 14 — Task 5)

- **Controlled Workflow Pipelines (`/api/v1/ai-workflows`):** Define, enable/disable, update, execute, cancel, and audit ordered multi-step AI workflows (`document_indexing`, `document_analysis`, `research_qa`, `deep_reasoning`, `document_comparison`, `report_generation`) across owned research sessions (`ai_workflows`, `ai_workflow_steps`, `workflow_executions`, `workflow_execution_steps` in migration `20261227_0007`, awaiting `alembic upgrade`).
- **Execution Safety & Isolation:** Reuses user BYOK credentials (`resolve_user_ai_provider`), forbids embedded API keys in configs, isolates interactive Q&A chat history (`_persist_messages=False` on intermediate steps), enforces per-user concurrency (`429`), session locking (`409`), retry/time/AI-call bounds, and lifecycle-safe execution history when PDFs or sessions are deleted.
- **Full Documentation:** See [docs/ai_workflows.md](docs/ai_workflows.md).

## 32. User Dashboard, Document Organization & Unified History (Phase 15)

- **Personal Dashboard (`/dashboard` & `GET /api/v1/dashboard/overview`):** Real-time personal library metrics (uploaded vs generated vs processed PDFs, favorites, research sessions, workflow execution breakdown), recent files, quick tool shortcuts, AI history, and recent activity timeline.
- **Advanced Library, Folders & Favorites (`/documents`, `/api/v1/documents/`, `/api/v1/folders`):** Filename search, origin/file-type/date filters, sorting by date/size/name, safe PDF renaming with path-traversal protection, inline page preview (`PdfPreviewModal`), favorites toggling, and flat personal folders (`document_folders` in migration `20261228_0008`) where folder deletion safely moves documents back to Root Library.
- **Unified AI History & Timeline (`/history`, `/api/v1/dashboard/ai-history`, `/api/v1/dashboard/timeline`):** Combines persisted AI chats, multi-doc research, PDF reports, translations, analyses, and workflow executions alongside privacy-safe document/edit/conversion/folder logs (`user_activity_logs`) with zero sensitive prompts or keys exposed.
- **Full Documentation:** See [docs/dashboard_and_history.md](docs/dashboard_and_history.md).

## 33. Security, Performance & Backup Procedures (Phase 17)

- **Hardened Security & Logging:** Enforces HTTP security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on auth/BYOK config routes), rate-limited `/auth/forgot-password` recovery requests, secret-redacting log filtering (`_SensitiveDataFilter` scrubbing API keys, JWTs, and Fernet ciphertexts), strict filename/batch limits on PDF uploads (`max 20` per batch), and protocol-safe external link handling.
- **Frontend & API Performance:** Lazy-loaded route code splitting (`React.lazy` + `Suspense`) and manual vendor chunking (`vendor-react`, `vendor-pdfjs`, `vendor-icons`) paired with single-pass dashboard AI activity aggregation.
- **Backup & Recovery:** See [docs/backup_and_recovery.md](docs/backup_and_recovery.md) for PostgreSQL 19 `pg_dump` / `pg_restore`, `backend/storage/` archival, and `AI_ENCRYPTION_KEY` recovery procedures.

## 34. Production Deployment (Phase 18 — Vercel + Render + Supabase)

- **Hosting Topology:** React/Vite frontend on **Vercel** ([vercel.json](frontend/vercel.json)), FastAPI backend on **Render Free** ([render.yaml](render.yaml)), PostgreSQL + private PDF object storage (`documate-documents` via `DOCUMENT_STORAGE_BACKEND=supabase`) on **Supabase**, with `DOCUMENT_STORAGE_BACKEND=local` preserved for local development.
- **Production Security & Connectivity:** Enforce `ENVIRONMENT=production`, `DEBUG=false`, `PRODUCTION_STRICT_STARTUP=true`, `DB_SSLMODE=require`, `AUTH_COOKIE_SECURE=true`, HTTPS `ALLOWED_ORIGINS`, and custom same-site subdomains (`app.<domain>` + `api.<domain>`) or same-origin proxy for reliable HttpOnly cookie auth without relying on ephemeral Render Free disk storage.
- **Full Documentation:** See [docs/production_deployment.md](docs/production_deployment.md) and [docs/backup_and_recovery.md](docs/backup_and_recovery.md) for complete setup, environment variables, Supabase pooler modes, safe pre-migration backups, and rollback steps.
