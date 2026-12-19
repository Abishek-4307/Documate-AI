# DocuMate AI — Phase 11: AI PDF Chat Guide

## 1. AI Provider & Model Architecture

DocuMate AI integrates an extensible async provider abstraction (`backend/app/services/ai_provider.py`) using `httpx.AsyncClient` with explicit request timeouts, safe error translation, and strict backend-only credential handling:

| Component | Selected Provider | Default Model | Env Variable | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **LLM (RAG Q&A)** | OpenAI / OpenAI-compatible API | `gpt-4o-mini` | `AI_LLM_MODEL` | Low-cost, fast JSON-capable chat model; compatible gateways can override `AI_BASE_URL`. |
| **Text Embeddings** | OpenAI / OpenAI-compatible API | `text-embedding-3-small` | `AI_EMBEDDING_MODEL` | `1536`-dimensional L2-normalized semantic embeddings (`AI_EMBEDDING_DIMENSIONS`). |

### API Cost, BYOK & Provider Behavior Notes
- **Bring Your Own Key (BYOK):** Every user supplies their own OpenAI API key via `/settings/ai` (or Profile settings). DocuMate AI never depends on or falls back to a shared project-owner personal API key.
- **Authenticated Encryption:** User API keys are encrypted on the backend with `cryptography.fernet.Fernet` using dedicated `AI_ENCRYPTION_KEY`, stored in `user_ai_configs` (`key_hint` masked as `sk-...abcd`), and decrypted strictly in memory for the owning user's requests.
- **No Silent Mock Fallback:** If a user has not configured an API key (`400`) or the server lacks a valid `AI_ENCRYPTION_KEY` (`503`) or OpenAI rejects the key (`502`), clear actionable errors are returned rather than fabricating responses.

---

## 2. Vector Storage & Database Migration

### PostgreSQL Compatibility Assessment
Inspection of the local PostgreSQL 19 instance (`pg_available_extensions`) confirmed that **`pgvector` (`vector`) is not installed** on the host database server. Rather than switching silently to a volatile in-memory vector store, DocuMate AI stores document chunks and normalized embedding vectors **persistently in PostgreSQL** (`document_chunks.embedding_vector` as `JSON` float arrays) with composite indexing on `(user_id, document_id, chunk_index)` and exact NumPy cosine similarity scoped strictly to the authenticated user and target document.

### Database Tables & Migrations (`20261219_0003` & `20261219_0004`)
The unapplied Alembic migrations `20261219_0003_create_ai_chat_tables.py` (revising `20261216_0002`) and `20261219_0004_create_user_ai_configs_table.py` (revising `20261219_0003`) define five tables with `ON DELETE CASCADE`:
1. `document_index_statuses` — Per-document status (`ready`, `failed`, `processing`), PDF SHA-256 hash, chunk count, digital vs OCR page counts, and embedding model tracking.
2. `document_chunks` — Normalized chunk text, 1-based page metadata, `source_type` (`digital_text` | `ocr`), SHA-256 content hashes, and normalized embedding vectors.
3. `chat_sessions` — User-owned conversations bound to a document (`title`, timestamps).
4. `chat_messages` — Ordered `user` and `assistant` turns, `insufficient_evidence` flag, `model_used`, and verified `citations` JSON.
5. `user_ai_configs` — Unique per-user Fernet-encrypted OpenAI API key (`encrypted_api_key`) and safe masked hint (`key_hint`).

> **Important:** Run `alembic upgrade head` inside `backend/` after reviewing and approving schema changes against your PostgreSQL database (`documate_ai`) before starting live production AI chat traffic.

---

## 3. Indexing & RAG Workflow

1. **Page-by-Page Text Extraction (`pdf_chunking_service.py`):**
   - Streams unencrypted PDFs page-by-page using PyMuPDF (keeping within `MAX_UPLOAD_SIZE_MB=25` and `MAX_PDF_PAGES=500`).
   - Preserves embedded digital text when `len(text) >= OCR_PAGE_TEXT_MIN_CHARS` (`25`), and automatically invokes Phase 10 OCR (`OcrService`) only on scanned pages lacking usable digital text.
   - Splits page text into overlapping chunks (`AI_CHUNK_SIZE_CHARS=1100`, `AI_CHUNK_OVERLAP_CHARS=180`), retaining `user_id`, `document_id`, `document_filename`, `page_number`, `chunk_index`, and `source_type`.
2. **Deduplicated Embedding Persistence:**
   - Computes file SHA-256 first; repeated index requests for unchanged PDFs with the same `AI_EMBEDDING_MODEL` reuse stored vectors without calling the embedding API unless `force_reindex=true`.
   - Failed re-index attempts preserve previously ready chunks cleanly.
3. **Grounded Retrieval, Citations & Prompt-Injection Defense (`ai_chat_service.py`):**
   - Embeds the question, filters chunks strictly by `(user_id, document_id)`, and ranks by cosine similarity.
   - If top similarity `< AI_MIN_SIMILARITY_SCORE` (`0.18`), returns an insufficient-evidence response with empty citations without guessing.
   - Wraps excerpts inside `<document_chunk>` tags marked explicitly in system instructions as **untrusted passive data**, defending against prompt-injection payloads inside PDFs.
   - Validates LLM `cited_chunk_indices` strictly against the actual retrieved chunks and deduplicates citations per page cleanly.

---

## 4. Authenticated API Endpoints (`/api/v1/ai-chat`)

All endpoints require authentication (`get_current_user`) and enforce user/document/session ownership (`404` on foreign resources):

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/ai-chat/status` | Non-secret AI models, BYOK readiness, and vector backend details |
| `GET` | `/api/v1/ai-chat/config` | Authenticated user's BYOK key status (`configured`, `masked_key`, `encryption_ready`) |
| `PUT` | `/api/v1/ai-chat/config` | Save or rotate encrypted personal OpenAI API key for current user |
| `DELETE` | `/api/v1/ai-chat/config` | Remove stored personal OpenAI API key for current user |
| `GET` | `/api/v1/ai-chat/documents/{document_id}/index-status` | Check indexing status, chunk count, and OCR/digital page counts |
| `POST` | `/api/v1/ai-chat/documents/{document_id}/index` | Extract text, generate embeddings, and store vectors (`force_reindex` optional) |
| `POST` | `/api/v1/ai-chat/sessions` | Create a new persistent conversation for a PDF (`201`) |
| `GET` | `/api/v1/ai-chat/sessions` | List user's conversations (optional `?document_id=` filter) |
| `GET` | `/api/v1/ai-chat/sessions/{session_id}` | Fetch conversation metadata, full history, and source citations |
| `DELETE` | `/api/v1/ai-chat/sessions/{session_id}` | Delete a conversation & its messages without deleting the source PDF |
| `POST` | `/api/v1/ai-chat/sessions/{session_id}/messages` | Submit a question, run RAG Q&A, persist turn and verified page citations |

---

## 5. Enabling AI PDF Chat Locally (BYOK)

1. Generate a dedicated Fernet encryption key on the backend (`backend/.env`):
   ```bash
   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```
   ```env
   AI_PROVIDER=openai
   AI_ENCRYPTION_KEY=<generated-fernet-key>
   AI_BASE_URL=https://api.openai.com/v1
   AI_LLM_MODEL=gpt-4o-mini
   AI_EMBEDDING_MODEL=text-embedding-3-small
   ```
2. Apply the Phase 11 database migrations (`alembic upgrade head` inside `backend/`) once database updates are approved.
3. Log in and open `/settings/ai` (or **Profile → OpenAI API Key (BYOK)**) to save your personal OpenAI API key (`sk-...`).
4. Open `/tools/chat-with-pdf`, select an uploaded PDF, click **Index PDF** (or ask a question directly), and click any **Page N** citation badge to inspect the exact source page preview.

---

## 6. Known Limitations

1. **Vector Search Scaling Without `pgvector`:** Cosine similarity loads a single owned document's chunk vectors (capped by `MAX_PDF_PAGES=500` and `AI_MAX_CHUNKS_PER_DOCUMENT=1200`) into Python/NumPy per query. Multi-document global search across thousands of PDFs should migrate `embedding_vector` to a `pgvector` HNSW index once the `vector` extension is available (e.g., on Supabase PostgreSQL).
2. **Process-Local Rate Limiting & Index Locks:** `AiChatRateLimiter` and `_DocumentIndexCoordinator` are in-process per worker; multi-worker Render deployments should pair them with Redis locks/rate counters.
3. **Database Migrations Unapplied by Default:** Migrations `20261219_0003` and `20261219_0004` were generated and tested against SQLite schema metadata cleanly but left unapplied on the live local PostgreSQL database per project policy.
