# DocuMate AI — Production Deployment Guide (Vercel + Render + Supabase)

This guide covers deploying **DocuMate AI** as a personal-use AI PDF platform using:

- **Frontend:** Vercel (`frontend/`)
- **Backend API:** Render (`backend/`)
- **Database:** Supabase PostgreSQL (managed PostgreSQL 16+)
- **Source Control:** GitHub (`main` branch auto-deploy)
- **AI Credentials:** User-managed Bring Your Own Key (**BYOK**), encrypted with server-side `AI_ENCRYPTION_KEY`

---

## 1. Architecture & Authentication / Cross-Origin Cookie Security

DocuMate AI authenticates browser sessions with **`HttpOnly`, signed JWT cookies** (`documate_access_token`) sent over `withCredentials: true` (never stored in `localStorage` or `sessionStorage`).

### Browser Third-Party Cookie Restrictions (Critical!)

If the frontend runs on default `https://<app>.vercel.app` and the backend runs on default `https://<api>.onrender.com`, browsers treat them as **cross-site**:

- `AUTH_COOKIE_SAMESITE=lax` cookies **will NOT be sent** on cross-site XHR/Axios requests (`vercel.app` → `onrender.com`).
- Even with `AUTH_COOKIE_SAMESITE=none` + `AUTH_COOKIE_SECURE=true`, Safari (ITP), Firefox Enhanced Tracking Protection, and strict Chrome privacy settings block third-party cookies across unrelated domains.

### Recommended Production Hosting Topologies

1. **Option 1 — Custom Root Domain (Safest & Recommended):**
   - Frontend: `https://app.<your-domain>` (Vercel)
   - Backend: `https://api.<your-domain>` (Render)
   - These share the **same root site** (`same-site`), so cookies remain **first-party** across all browsers!
   - Backend settings:
     - `ALLOWED_ORIGINS=https://app.<your-domain>`
     - `AUTH_COOKIE_SECURE=true`
     - `AUTH_COOKIE_SAMESITE=lax`
     - `AUTH_COOKIE_DOMAIN=.<your-domain>` (or leave empty if routing via Option 2)
   - Frontend setting:
     - `VITE_API_BASE_URL=https://api.<your-domain>/api/v1`

2. **Option 2 — Same-Origin Vercel Rewrite Proxy (Works on Free `*.vercel.app` Without Buying a Domain):**
   - Route `/api/v1/:path*` on Vercel to `https://<your-render-service>.onrender.com/api/v1/:path*` inside `frontend/vercel.json`:
     ```json
     {
       "source": "/api/v1/(.*)",
       "destination": "https://<your-render-service>.onrender.com/api/v1/$1"
     }
     ```
     *(Place this rule **before** the catch-all `/(.*) -> /index.html` rule.)*
   - Frontend setting: `VITE_API_BASE_URL=/api/v1`
   - Backend settings: `AUTH_COOKIE_SAMESITE=lax`, `AUTH_COOKIE_SECURE=true`, `ALLOWED_ORIGINS=https://<your-app>.vercel.app`
   - **Tradeoff:** Placing Vercel in front of the backend as a proxy adds an extra intermediary hop for file uploads and long-running AI requests: custom proxy code running on Vercel Functions is subject to Vercel Function request payload and execution-duration limits, while external HTTP rewrites in `vercel.json` still depend on proxy timeout/buffering behavior for multi-megabyte PDF uploads and long OCR or AI workflows. **Option 1** (custom subdomains hitting Render directly) avoids any intermediary proxy limitations.

3. **Option 3 — Temporary Separate Default Domains (`*.vercel.app` + `*.onrender.com`, Dev/Testing Only):**
   - Backend settings: `AUTH_COOKIE_SECURE=true`, `AUTH_COOKIE_SAMESITE=none`, `AUTH_COOKIE_DOMAIN=`, `ALLOWED_ORIGINS=https://<your-app>.vercel.app`
   - **Limitation:** Fails in browsers blocking third-party cookies (Safari, Firefox strict mode, Chrome incognito/cookie-blocked profiles). Migrate to Option 1 before daily personal use.

---

## 2. Supabase PostgreSQL Setup

### Direct vs Pooled Connections (Important for Render)

| Connection Type | Port | Best For | Pool Settings |
| :--- | :--- | :--- | :--- |
| **Session Pooler** (IPv4 Supavisor) | `5432` | **Render Web Service runtime & Alembic CLI** (most reliable IPv4 support) | `DB_USE_NULL_POOL=false`, `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=5`, `DB_SSLMODE=require` |
| **Transaction Pooler** (PgBouncer) | `6543` | High-concurrency short transactions (NOT for Alembic) | `DB_USE_NULL_POOL=true`, `DB_SSLMODE=require` |
| **Direct Connection** | `5432` (`db.<ref>.supabase.co`) | Local IPv6 networks & direct `pg_dump` | Standard direct URL + `?sslmode=require` |

> **Why Session Pooler (`5432`) for Render?** Render containers commonly lack outbound IPv6 routing to Supabase's default `db.<ref>.supabase.co` endpoint, while Supabase's Session Pooler (`aws-0-<region>.pooler.supabase.com:5432`) supports IPv4, SQLAlchemy pooling, and Alembic migrations safely.

### Schema Migrations (`alembic upgrade head`) vs. Existing Data Migration

> **Important distinction:** `alembic upgrade head` **only creates or updates the database schema** (tables, constraints, and indexes). It **does not** copy or migrate existing rows (users, uploaded/generated PDFs, folders, research sessions, workflows, or encrypted BYOK API keys) from your local PostgreSQL database.

#### A. Setting Up a New, Empty Supabase Database (Fresh Install)

Use this workflow when starting clean on Supabase without transferring local data:

```powershell
# In PowerShell from the backend directory (supply your Supabase Session Pooler URI locally; never commit it):
cd "D:\Documated AI\backend"
$env:DATABASE_URL = "<your-supabase-session-pooler-url-with-sslmode=require>"
.\.venv\Scripts\alembic.exe current
.\.venv\Scripts\alembic.exe upgrade head
```

#### B. Migrating Existing Local PostgreSQL Data (`documate_ai`) to Supabase

Use this workflow to preserve existing local users, document records, activity history, and BYOK keys when moving to Supabase:

1. **Back up local PostgreSQL (`documate_ai`, port `5433`) and verify any target Supabase snapshot locally** using PowerShell (supply your credentials locally via `$env:...` in your terminal session — never expose passwords in files or committed scripts):

```powershell
# Local backup of existing documate_ai database
$env:LOCAL_DB_URL = "<your-local-postgres-19-database-url>"
& "C:\Program Files\PostgreSQL\19\bin\pg_dump.exe" `
  --dbname="$env:LOCAL_DB_URL" `
  --format=custom `
  --no-owner `
  --no-acl `
  --file="local_documate_ai_$(Get-Date -Format 'yyyyMMdd_HHmmss').backup"

# Optional pre-upgrade / pre-restore snapshot of an existing Supabase target database
$env:SUPABASE_DB_URL = "<your-supabase-session-or-direct-database-url>"
& "C:\Program Files\PostgreSQL\19\bin\pg_dump.exe" `
  --dbname="$env:SUPABASE_DB_URL" `
  --format=custom `
  --no-owner `
  --no-acl `
  --file="supabase_before_change_$(Get-Date -Format 'yyyyMMdd_HHmmss').backup"
```

2. **Restore the local archive into a clean Supabase database** using `C:\Program Files\PostgreSQL\19\bin\pg_restore.exe` (`--no-owner --no-acl --dbname="$env:SUPABASE_DB_URL"`).
3. **Verify Alembic revision alignment** (`.\backend\.venv\Scripts\alembic.exe current` should report `20261228_0008 (head)`; run `upgrade head` only if newer schema revisions exist, after confirming your backup).
4. **Transfer uploaded/generated files & preserve `AI_ENCRYPTION_KEY`:** Copy local PDFs from `backend/storage/` onto your Render Persistent Disk (`/var/data/documate/documents`), and copy the **exact same `AI_ENCRYPTION_KEY`** from local `backend/.env` into Render so encrypted BYOK OpenAI keys stay readable.

Never store database passwords in Git, `.env.example`, or Vercel environment variables.

---

## 3. Complete Environment Variables Reference

Generate fresh production secrets locally from the **repository root** using the backend virtual environment (never commit outputs):

```powershell
# Strong JWT signing secret (>= 32 chars)
.\backend\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"

# Fernet BYOK API key encryption key (KEEP STABLE FOREVER; omit regenerating if migrating existing encrypted DB rows!)
.\backend\.venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

### Render Backend Environment Variables

| Variable | Required | Production Example / Guidance | Notes |
| :--- | :--- | :--- | :--- |
| `ENVIRONMENT` | Yes | `production` | Disables `/docs`, `/redoc`, `/openapi.json`; enables HTTPS checks |
| `DEBUG` | Yes | `false` | Never enable debug in production |
| `LOG_LEVEL` | No | `INFO` | Scrubbed via `_SensitiveDataFilter` |
| `PRODUCTION_STRICT_STARTUP` | Yes | `true` | Fails fast if required secrets/origins are misconfigured |
| `DATABASE_URL` | Yes | `postgresql://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require` | Supabase connection URI (never expose publicly) |
| `DB_SSLMODE` | Yes | `require` | Enforces TLS encryption to Supabase |
| `DB_USE_NULL_POOL` | No | `false` (`true` only on port `6543` transaction pooler) | Keeps SQLAlchemy pooling compatible |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | No | `5` / `5` | Sized cleanly for Render + Supabase pool limits |
| `SECRET_KEY` | Yes | `<generated-48-byte-url-safe-secret>` | Used to sign auth JWTs (`>= 32` chars) |
| `AI_ENCRYPTION_KEY` | Yes | `<generated-fernet-key>` | **CRITICAL:** Rotating breaks stored user BYOK keys |
| `ALLOWED_ORIGINS` | Yes | `https://<your-frontend-domain>` | Exact HTTPS origin(s), comma-separated, NO `*`, NO trailing `/` |
| `AUTH_COOKIE_SECURE` | Yes | `true` | Forces `Secure` cookies over HTTPS |
| `AUTH_COOKIE_SAMESITE` | Yes | `lax` (same-site/proxy) or `none` (cross-site HTTPS) | `none` requires `AUTH_COOKIE_SECURE=true` |
| `AUTH_COOKIE_DOMAIN` | No | `.<your-domain>` or blank | Set ONLY for shared root-domain subdomains |
| `DOCUMENT_STORAGE_BACKEND` | Yes | `supabase` (`local` in dev) | Routes PDF persistence to private Supabase Storage instead of ephemeral Render disk |
| `SUPABASE_URL` | Yes (prod) | `https://<project-ref>.supabase.co` | Backend-only Supabase project URL (NEVER put in `VITE_*`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (prod) | `<supabase-service-role-key>` | **SECRET:** Backend-only credential; NEVER expose to frontend/Vercel |
| `SUPABASE_STORAGE_BUCKET` | Yes (prod) | `documate-documents` | Must be created as a **private** bucket (not public) |
| `SUPABASE_STORAGE_TIMEOUT_SECONDS` | No | `30.0` | Timeout in seconds for Supabase Storage HTTP calls |
| `MAX_UPLOAD_SIZE_MB` | No | `25` | Matches backend validator & Supabase bucket file size cap |
| `AI_PROVIDER` / `AI_BASE_URL` | No | `openai` / `https://api.openai.com/v1` | User BYOK keys supplied per user in `/settings/ai` |

### Vercel Frontend Environment Variables

| Variable | Required | Value | Notes |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Yes | `https://<your-api-domain>/api/v1` (or `/api/v1` if proxied) | Public URL only — NEVER put secrets (`SECRET_KEY`, `DATABASE_URL`, `AI_ENCRYPTION_KEY`, OpenAI keys) in `VITE_*` variables |

---

## 4. Render Deployment Setup (Backend)

A ready-to-use Blueprint is provided in [render.yaml](../render.yaml). Manual Render setup steps:

1. Connect your GitHub repository in Render (**New → Web Service**).
2. Configure build and runtime settings:
   - **Root Directory:** `backend`
   - **Runtime:** Python `3.12.4`
   - **Build Command:** `pip install --upgrade pip && pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'`
   - **Health Check Path:** `/api/v1/health`
   - **Auto-Deploy:** Enabled on branch `main`
3. Attach private Supabase Storage configuration (`DOCUMENT_STORAGE_BACKEND=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=documate-documents`) so **no paid Render Persistent Disk is required**. Render Free container storage is ephemeral; local `storage/` files on Render Free disappear on sleep/redeploy, while Supabase Storage persists documents durably and PDF processing services use short-lived `/tmp` files cleaned up immediately after each request.
4. Add all Render environment variables from Section 3.
5. Verify `https://<your-render-service>/api/v1/health` returns HTTP `200` with `"database": "connected"` and `"environment": "production"`.

> **Render Free & Supabase Free Limitations:** Render Free instances sleep after inactivity (~15 minutes) and allow up to 512 MB RAM with ephemeral disk; cold starts take ~30–60 seconds. Supabase Free Storage includes 1 GB total file storage and monthly egress limits suitable for personal-use PDF libraries. Core PDF tools (`pymupdf`, `pypdf`, `pdfplumber`, `python-docx`, `openpyxl`, `python-pptx`, `pyhanko`, `rapidocr-onnxruntime`) install from Python wheels; LibreOffice and native Tesseract are optional OS packages omitted from Render's default Python runtime.

---

## 4A. Private Supabase Storage Setup & Existing PDF Migration

### Bucket & Security Configuration (Required Manual Steps)
1. In **Supabase Dashboard → Storage → Buckets**, create a bucket named **`documate-documents`**.
2. Set **Public bucket = OFF** (private bucket only).
3. Configure bucket restrictions:
   - File size limit: **`25 MB`** (`26214400` bytes).
   - Allowed MIME types: `application/pdf` (plus `application/octet-stream` if needed for legacy uploads).
4. Do **not** add anonymous `SELECT` / `INSERT` / `DELETE` RLS policies and do **not** expose user PDF tables through the public Supabase Data API without strict backend ownership checks. The FastAPI backend enforces JWT auth + `document.user_id == current_user.id` before every upload, download stream, preview, transformation, or deletion using `{user_id}/{stored_filename}` paths validated against traversal.
5. Copy `Project URL` → `SUPABASE_URL` and `service_role` secret → `SUPABASE_SERVICE_ROLE_KEY` **only into Render Dashboard env vars** (never into `frontend/`, `.env.example`, or Git).

### Migrating Existing Local PDFs to Supabase Storage

After your PostgreSQL rows are present in Supabase, transfer existing local PDFs safely without touching database records or deleting local files:

```powershell
# From D:\Documated AI\backend (supply SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in local terminal session or backend/.env):
cd "D:\Documated AI\backend"

# 1. Preview planned uploads and verify checksums cleanly without uploading
.\.venv\Scripts\python.exe -m scripts.migrate_local_pdfs_to_supabase --dry-run

# 2. Execute idempotent upload + remote existence, byte-size, and SHA-256 verification
.\.venv\Scripts\python.exe -m scripts.migrate_local_pdfs_to_supabase
```

The utility reads each `documents.storage_path` row (for example `{user_id}/{stored_filename}`), skips files already in Supabase Storage with a matching SHA-256 checksum, verifies size + SHA-256 after upload, and never modifies database rows or local files.

---

## 5. Vercel Deployment Setup (Frontend)

SPA routing fallback and HTTP security headers are configured in [frontend/vercel.json](../frontend/vercel.json).

1. Import your GitHub repository in Vercel (**Add New → Project**).
2. Configure project build settings:
   - **Root Directory:** `frontend`
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Add `VITE_API_BASE_URL` in Vercel **Environment Variables** (`Production` and `Preview` if needed).
4. Enable GitHub automatic deployments on pushes to `main`.
5. Verify deep React Router routes (e.g., `/dashboard`, `/tools/edit-pdf`, `/login`) load directly without HTTP `404` and confirm browser Network calls reach Render over HTTPS with `200` / `401` (never `localhost`).

---

## 6. Monitoring, Maintenance & Troubleshooting

- **Health probe:** Poll `GET /api/v1/health` (`200` when Postgres connects, `503` when unreachable).
- **Render logs:** Watch Render Logs for `Production readiness check:` startup warnings (`SECRET_KEY`, `AI_ENCRYPTION_KEY`, `ALLOWED_ORIGINS`, `DATABASE_URL`). `_SensitiveDataFilter` automatically scrubs API keys, Bearer tokens, Fernet ciphertexts, and signed query tokens.
- **Storage errors (`404` / `500` on document download or processing):**
  - `404 Document file is unavailable`: Run `scripts.migrate_local_pdfs_to_supabase --dry-run` to confirm the document's `storage_path` exists inside private bucket `documate-documents`.
  - `Document storage upload failed (status 401/403)`: Verify `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL` match the active Supabase project and bucket name (`SUPABASE_STORAGE_BUCKET=documate-documents`).
  - `502` / Network Timeout after idle: Render Free instances sleep after ~15 min inactivity; Axios uses a `15s` base timeout (`30s–240s` for upload/AI endpoints).
- **401 immediately after login:** Check `ALLOWED_ORIGINS` exact scheme/host match (no trailing `/`), `AUTH_COOKIE_SECURE=true`, and cross-origin `SameSite` vs custom domain topology (Section 1).
- **BYOK decryption failure (`InvalidToken`):** Indicates `AI_ENCRYPTION_KEY` changed or was cleared. Restore the exact original `AI_ENCRYPTION_KEY`.
- **Rollback:** Use Vercel **Deployments → Promote/Rollback** and Render **Manual Deploy → Earlier Commit**, keeping `AI_ENCRYPTION_KEY` untouched and using pre-migration `pg_dump` archives for database restoration (see [backup_and_recovery.md](backup_and_recovery.md)).
