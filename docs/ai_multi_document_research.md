# DocuMate AI — Phase 14 (Task 2): Multi-Document Research Backend Guide

## 1. Overview & Separation from Phases 11–13

DocuMate AI's Multi-Document Research backend allows an authenticated user to create persistent research workspaces across **2 to 10** owned PDFs, ask questions synthesized across those documents, attach or detach PDFs over time, and inspect lifecycle-safe citations tied back to exact source documents and pages.

- **Distinct from Phase 11 (`ChatSession`):** Phase 11 remains single-PDF (`chat_sessions.document_id` non-nullable FK). Multi-Document Research introduces normalized multi-PDF workspaces (`research_sessions` + `research_session_documents` + `research_messages`) that survive detaching or deleting individual PDFs.
- **Distinct from Phases 12 & 13 (`compare-documents`, `cross-language-analysis`):** Phases 12–13 provide one-shot structured comparison reports; Multi-Document Research provides persistent conversational Q&A backed by semantic vector retrieval.
- **Reused Infrastructure:** Zero duplicate embedding tables or BYOK settings are introduced. Indexing, OCR fallback (`OcrService` via `extract_and_chunk_pdf`), persistent `DocumentChunk` + `DocumentIndexStatus` vectors, Fernet-encrypted BYOK key lookup (`AiChatService.resolve_user_ai_provider`), and sliding-window rate limiting (`ai_chat_rate_limiter`) are reused directly.

---

## 2. Database Models & Migration (`20261227_0006`)

Added in `backend/app/models/ai_research.py` and defined in `backend/alembic/versions/20261227_0006_create_research_tables.py` (revising `20261225_0005`):

1. **`research_sessions` (`ResearchSession`):** UUID PK, `user_id` (`users.id`, `ON DELETE CASCADE`), `title`, `status` (`"active"` | `"archived"`), UTC timestamps (`created_at`, `updated_at`, `last_activity_at`).
2. **`research_session_documents` (`ResearchSessionDocument`):** Normalized association table linking `session_id` (`research_sessions.id`, `ON DELETE CASCADE`), `document_id` (`documents.id`, `ON DELETE CASCADE`), and `user_id` (`users.id`, `ON DELETE CASCADE`) with unique constraint `uq_research_session_docs_session_doc`.
3. **`research_messages` (`ResearchMessage`):** Persists ordered user/assistant turns, validated `citations` JSON, concise `response_metadata` JSON, `model_used`, `insufficient_evidence`, and `created_at`.

> **Note:** Existing tables (`documents`, `document_chunks`, `document_index_statuses`, `chat_sessions`, `chat_messages`, `user_ai_configs`, `translation_history_*`) are untouched, and `workflow_runs` is intentionally deferred until Task 5.

---

## 3. Multi-Document Retrieval & Limits

- **Session Document Limits:** Minimum **2** distinct owned PDFs on creation; maximum **10** documents per session (`MAX_RESEARCH_DOCUMENTS = 10`).
- **Indexing Safeguard:** At most **3** unindexed or SHA-256-stale PDFs are indexed inline during a single question turn (`MAX_INDEX_PER_TURN = 3`). Already-indexed PDFs skip OpenAI embedding calls; deferred documents return clear warnings so the user can index them via `/api/v1/ai-chat/documents/{document_id}/index` or continue in a follow-up turn.
- **Balanced Ranking:** Exact NumPy cosine similarity retrieves chunks strictly scoped to `(user_id, active session document_ids)`. A two-pass balanced selector reserves top matching chunks per document before filling remaining `top_k` slots (`default=10`, `max=16`) globally, preventing one long PDF from crowding out shorter PDFs.
- **Prompt & History Bounds:** Maximum question length `2,000` characters (`AI_CHAT_MAX_QUESTION_CHARS`), maximum retrieved context `16,000` characters (`MAX_RESEARCH_CONTEXT_CHARS`), last `6` conversation turns (`MAX_RESEARCH_HISTORY_TURNS`), and `240`-character citation excerpts (`MAX_RESEARCH_EXCERPT_CHARS`).

---

## 4. Authenticated API Endpoints (`/api/v1/ai-research`)

All endpoints require authentication (`get_current_user`) and return HTTP `404` for inaccessible or cross-user resources:

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/ai-research/sessions` | Create a multi-document research session (`2–10` owned PDFs, `201`) |
| `GET` | `/api/v1/ai-research/sessions` | List paginated user sessions (`?page=&page_size=&document_id=&status=`) |
| `GET` | `/api/v1/ai-research/sessions/{session_id}` | Fetch session summary, attached PDFs, index statuses, and warnings |
| `PATCH` | `/api/v1/ai-research/sessions/{session_id}` | Rename or update status (`active` / `archived`) of an owned session |
| `DELETE` | `/api/v1/ai-research/sessions/{session_id}` | Delete session, links, and messages without deleting PDFs or chunks |
| `POST` | `/api/v1/ai-research/sessions/{session_id}/documents` | Attach additional owned PDFs (`<= 10` total) |
| `DELETE` | `/api/v1/ai-research/sessions/{session_id}/documents/{document_id}` | Detach a PDF from the session without deleting the PDF |
| `GET` | `/api/v1/ai-research/sessions/{session_id}/messages` | Retrieve paginated messages with lifecycle-sanitized citations |
| `POST` | `/api/v1/ai-research/sessions/{session_id}/messages` | Run multi-document retrieval + grounded synthesis and persist turn |

---

## 5. Citation Traceability & Deletion Lifecycle

- Citations are generated strictly from database chunks matched via prompt integer `ref_id` values (`cited_ref_ids`), carrying `document_id`, `document_filename`, `page_number`, `page_end`, `chunk_index`, `content_hash`, `source_type`, `score`, and bounded `excerpt`.
- **Detached Document:** Removing a PDF from a session removes only the `research_session_documents` row; historical citations remain viewable (`document_available: true`, `attached_to_session: false`, `preview_available: true`).
- **Permanently Deleted Document:** Deleting a PDF removes only its association link (`ON DELETE CASCADE`); sessions and messages stay intact, while read-time sanitization scrubs `excerpt` to `null` (`document_available: false`, `preview_available: false`) so deleted PDF contents are never exposed.

---

## 6. Phase 14 (Task 3): Advanced Multi-Step Reasoning (`reasoning_mode="deep"`)

Passing `"reasoning_mode": "deep"` to `POST /api/v1/ai-research/sessions/{session_id}/messages` activates `MultiStepReasoningEngine` ([ai_reasoning_engine.py](file:///d:/Documated%20AI/backend/app/services/ai_reasoning_engine.py)) without changing existing database schemas or adding duplicate endpoints:

1. **Intelligent Question Decomposition (`QuestionDecomposer`):** Breaks multi-part research questions into up to `AI_REASONING_MAX_SUBQUESTIONS` (`5`) focused, non-redundant sub-questions while detecting comparison, summarization, contradiction, and trend needs. Falls back deterministically if LLM output is malformed or empty.
2. **Research Planning (`ResearchPlanner`):** Produces an acyclic DAG of up to `AI_REASONING_MAX_STEPS` (`5`) typed steps (`fact_extraction`, `document_summarization`, `comparison`, `relationship_analysis`, `contradiction_detection`, `evidence_verification`, `final_synthesis`).
3. **Iterative & Adaptive Retrieval:** Batch-embeds planned step queries cleanly over active session `DocumentChunk` vectors with balanced multi-document selection and deduplication. When `EvidenceEvaluator` identifies missing coverage, up to `AI_REASONING_MAX_RETRIEVAL_ATTEMPTS_PER_STEP - 1` adaptive follow-up retrieval hops execute without repeating previously unsuccessful queries.
4. **Evidence Evaluation & Cross-Document Synthesis:** Separates supported, partially supported, conflicting claims, and evidence gaps while preserving each document's identity, scrubbing untrusted PDF boundaries, and validating every citation strictly against retrieved chunks (`cited_ref_ids`).
5. **Bounded Execution & Privacy:** Enforces `AI_REASONING_MAX_TOTAL_CHUNKS=24`, `AI_REASONING_MAX_CONTEXT_CHARS=20000`, `AI_REASONING_MAX_LLM_CALLS=6`, `AI_REASONING_MAX_EXECUTION_SECONDS=90.0`, per-session concurrency locking (`HTTP 409`), and stores only concise execution telemetry in `response_metadata` (never raw chain-of-thought or API keys).

---

## 7. Phase 14 (Task 4): AI Document Synthesis & Searchable PDF Generator

Authenticated endpoints mounted cleanly on `/api/v1/ai-research` without requiring any new database migration (`20261227_0006` remains head; generated PDFs persist to `documents` and report records persist cleanly with `role="report"` isolated from Q&A threads):

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/ai-research/sessions/{session_id}/reports` | Plan, collect session evidence, synthesize report content, render Unicode PDF, and persist (`201`) |
| `GET` | `/api/v1/ai-research/sessions/{session_id}/reports` | List paginated generated reports with live ownership checks on generated PDFs and cited sources |

### Key Architecture Highlights
- **Report Types & Modular Templates:** Supports `executive_summary`, `comprehensive_research`, `comparative_analysis`, `technical_report`, `business_analysis`, `academic_report`, and `custom`, rendered through 5 declarative CSS themes (`executive`, `comprehensive_research`, `comparison`, `technical`, `academic`) with strict `html.escape` and zero arbitrary HTML injection.
- **Unicode, RTL & Verified Fonts (`ReportPdfRenderer`):** Uses `FontRegistryService` exclusively (SHA-256 checksums + OS/2 `fsType` embedding verification on bundled `Liberation Sans`/`Serif`/`Mono` & `Noto Sans` plus verified OS fallback fonts when permitted), automatic RTL/mixed BiDi layout alignment, cover page, optional TOC, structured lists/tables, headers/footers with page numbering, and real searchable text validated via both `PyMuPDF` and `pypdf`.
- **Bounded Controls (`Settings`):** `AI_REPORT_MAX_SECTIONS=20`, `AI_REPORT_MAX_PAGES=100`, `AI_REPORT_MAX_CONTENT_CHARS=120000`, `AI_REPORT_MAX_TABLE_ROWS=40`, `AI_REPORT_MAX_TABLE_COLS=8`, `AI_REPORT_MAX_INSTRUCTIONS_CHARS=2000`, `AI_REPORT_MAX_AI_CALLS=5`, `AI_REPORT_MAX_EXECUTION_SECONDS=120.0`.
- **Atomic Persistence & Lifecycle Safety:** Generated PDFs are stored with UUID filenames in user storage and saved atomically with `Document` creation (rolling back DB + deleting temporary/stored PDF on failure), leaving original source PDFs unchanged.

---

## 8. Known Limitations

1. **Vector Search Scaling Without `pgvector`:** Loading up to `10` fully indexed PDFs (`<= 1,200` chunks each) loads JSON vectors into NumPy per query; `MAX_RESEARCH_DOCUMENTS = 10` keeps memory bounded until `pgvector` is available.
2. **Synchronous Multi-PDF OCR Latency & Execution Windows:** Up to `3` large scanned PDFs indexed in one call share request execution time (`AI_REASONING_MAX_EXECUTION_SECONDS=90.0` / `AI_REPORT_MAX_EXECUTION_SECONDS=120.0`). Pre-indexing large scanned PDFs via `POST /api/v1/ai-chat/documents/{document_id}/index` avoids timeouts.
3. **Host Fallback Dependency for Non-Latin Scripts:** Bundled `Liberation` and `Noto Sans` fonts cover Latin, Cyrillic, and Greek natively; Arabic/RTL, Devanagari, Tamil, and CJK scripts rely on OS/2 `fsType`-permitted host fallback fonts when available on the host OS.
4. **Next Phase 14 Milestones:** PDF Workflow Automation backend is documented in [docs/ai_workflows.md](docs/ai_workflows.md) (Task 5); frontend research, synthesis, and workflow UI belong to subsequent Phase 14 tasks.
