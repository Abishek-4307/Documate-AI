# AI Workflow Automation Engine (Phase 14 — Task 5)

DocuMate AI provides a controlled, authenticated sequential **AI Workflow Automation Engine** under `/api/v1/ai-workflows` for automating multi-step PDF research, analysis, reasoning, comparison, and report synthesis pipelines using each user's configured BYOK API key.

---

## 1. Architecture & Controlled Step Types

Workflows execute synchronously in deterministic `step_order` over an owned Multi-Document Research Session (`2–10` PDFs, or single-PDF where applicable, excluding `document_comparison` which enforces `>= 2` PDFs). There are **no** arbitrary shell, Python, webhook, eval, or dynamic code execution capabilities.

| Step Type | Description | Reused Engine |
| :--- | :--- | :--- |
| `document_indexing` | Ensures session PDFs have up-to-date vector embeddings (and OCR fallback when needed) | `AiChatService.index_document` |
| `document_analysis` | Runs focused thematic/structured extraction over target session PDFs without altering Q&A chat history | `AiResearchService.ask_question` (`standard`, ephemeral) |
| `research_qa` | Answers a workflow question across target session PDFs with verified citations | `AiResearchService.ask_question` (`standard`, ephemeral) |
| `deep_reasoning` | Decomposes complex queries, plans multi-hop retrieval, and synthesizes cross-document evidence | `AiResearchService.ask_question` (`deep`, ephemeral) |
| `document_comparison` | Compares similarities, differences, and discrepancies across `>= 2` session PDFs preserving source identity | `AiResearchService.ask_question` (`deep`, ephemeral) |
| `report_generation` | Plans, cites, and renders a searchable Unicode/RTL PDF report into the user's Document Library | `AiReportSynthesisService.generate_report` |

> **Q&A Chat Thread Isolation:** Intermediate analytical steps (`document_analysis`, `research_qa`, `deep_reasoning`, `document_comparison`) pass `_persist_messages=False` so interactive Q&A chat threads (`GET /api/v1/ai-research/sessions/{id}/messages`) stay clean, while `report_generation` saves both the synthesized `Document` record and its isolated `role="report"` record.

---

## 2. Database Schema & Migration (`20261227_0007`)

Migration `backend/alembic/versions/20261227_0007_create_workflow_tables.py` (`down_revision="20261227_0006"`) introduces four normalized PostgreSQL tables without modifying any Phase 1–14 Task 4 tables:

1. `ai_workflows`: User-owned workflow definitions (`name`, `description`, JSON `configuration`, `is_enabled`).
2. `ai_workflow_steps`: Ordered workflow step definitions (`step_key`, `step_order`, `step_type`, `name`, JSON `configuration`, JSON `depends_on`), cascading on workflow delete.
3. `workflow_executions`: Execution run records (`workflow_id` `ON DELETE SET NULL`, `workflow_name_snapshot`, `research_session_id` `ON DELETE SET NULL`, `status`, `current_step_order`, `total_steps`, `completed_steps`, `failed_steps`, `output_document_ids`, `summary_text`, `error_message`, timestamps).
4. `workflow_execution_steps`: Per-step execution audit & output records (`execution_id` `ON DELETE CASCADE`, `step_key`, `step_order`, `step_type`, `status`, `retry_count`, `output_document_id` `ON DELETE SET NULL`, `result_summary`, `error_message`, timestamps).

Deleting a workflow (`DELETE /api/v1/ai-workflows/{workflow_id}`) preserves execution history, research sessions, and generated PDF documents. Deleting a generated PDF or research session preserves historical execution metadata while flagging `generated_document_available=false` / `session_available=false` and `download_url=null` at read time.

---

## 3. Authenticated Endpoints (`/api/v1/ai-workflows`)

All endpoints require authentication (`get_current_user`) and enforce strict `current_user.id` ownership checks (returning `404` for non-owned resources):

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/ai-workflows` | Create a workflow definition with validated DAG `depends_on` and typed step schemas (`201`) |
| `GET` | `/api/v1/ai-workflows` | List user-owned workflows (paginated, filterable by `is_enabled`) |
| `GET` | `/api/v1/ai-workflows/{workflow_id}` | Get workflow definition and ordered steps |
| `PATCH` | `/api/v1/ai-workflows/{workflow_id}` | Partially update workflow metadata, `is_enabled`, or step definitions |
| `POST` | `/api/v1/ai-workflows/{workflow_id}/enable` | Enable workflow |
| `POST` | `/api/v1/ai-workflows/{workflow_id}/disable` | Disable workflow without deleting history |
| `DELETE` | `/api/v1/ai-workflows/{workflow_id}` | Delete workflow definition while preserving sessions, PDFs, and execution history |
| `POST` | `/api/v1/ai-workflows/{workflow_id}/execute` | Execute an enabled workflow sequentially against an owned research session (`201`) |
| `GET` | `/api/v1/ai-workflows/executions` | List user-owned execution history (filterable by `workflow_id`, `research_session_id`, `status`) |
| `GET` | `/api/v1/ai-workflows/executions/{execution_id}` | Retrieve full execution details, step summaries, and live document download availability |
| `GET` | `/api/v1/ai-workflows/executions/{execution_id}/progress` | Retrieve execution progress counters and per-step statuses |
| `POST` | `/api/v1/ai-workflows/executions/{execution_id}/cancel` | Cooperatively cancel a `pending` or `running` execution (`400` if already terminal) |

---

## 4. Non-Deadlocking Coordination & Execution Budgets

- **Coordination Hierarchy:** `AiWorkflowService.execute_workflow` acquires `workflow_concurrency_coordinator` (per-user active limit, HTTP `429`) followed by `reasoning_execution_coordinator` (per `(user_id, research_session_id)` lock, HTTP `409`), then passes internal `_skip_session_lock=True` and `_skip_rate_limit=True` flags into delegated Phase 14 Tasks 2–4 services so multi-step runs never self-deadlock on the session lock.
- **Controlled Settings Bounds (`Settings`):**
  - `AI_WORKFLOW_MAX_STEPS = 6`
  - `AI_WORKFLOW_MAX_EXECUTION_SECONDS = 180.0`
  - `AI_WORKFLOW_MAX_AI_CALLS = 10`
  - `AI_WORKFLOW_MAX_CONCURRENT_PER_USER = 2`
  - `AI_WORKFLOW_MAX_RETRIES = 1` (transient HTTP `503`/`504` only)
  - `AI_WORKFLOW_MAX_OUTPUT_CHARS = 50000`
  - `AI_WORKFLOW_MAX_CONFIG_BYTES = 16384`
- **Security Controls:**
  - Rejects embedded credential keys (`api_key`, `openai_api_key`, `secret_key`, `token`, `password`, etc.) anywhere inside workflow or step configuration JSON (`422`).
  - Resolves user BYOK credentials strictly at execution time via `AiChatService.resolve_user_ai_provider` (HTTP `400` when unconfigured), scrubbing any secret-like substrings from persisted error messages and summaries.
  - Passes bounded upstream context strictly through prompt sections framed as untrusted data alongside PDF excerpts.

---

## 5. Known Limitations

1. **In-Process Coordinators:** Concurrency (`workflow_concurrency_coordinator`) and cancellation (`workflow_cancellation_registry`) state live in single-process memory, suitable for personal single-instance deployment; multi-worker deployments would require shared Redis coordination.
2. **Synchronous Execution Window:** Complex 6-step pipelines share the HTTP request execution window (`AI_WORKFLOW_MAX_EXECUTION_SECONDS = 180.0`), making pre-indexing large scanned PDFs advisable.
3. **Frontend Integration Pending:** Task 5 covers the backend workflow engine and migration definition; frontend workflow builder and monitoring UI belong to subsequent Phase 14 tasks.
