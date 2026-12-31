# DocuMate AI — Backup & Recovery Guide

This guide documents safe backup and recovery procedures for a personal-use **DocuMate AI** deployment covering the PostgreSQL 19 database, private document storage, and environment encryption keys.

---

## 1. Critical Assets to Back Up

A complete, recoverable snapshot requires **all three** components:

1. **PostgreSQL 19 database (`documate_ai`)**: Stores users, folders, document metadata, research sessions, workflows, translation history, encrypted BYOK API keys, and activity logs.
2. **Local document storage (`backend/storage/`)**: Stores UUID-named uploaded PDFs, generated PDFs (edited, compressed, converted, signed, translated, OCR, and AI synthesis reports), and user artifacts.
3. **Backend environment configuration (`backend/.env`)**:
   - **`SECRET_KEY`**: Signs authentication JWTs (rotating invalidates active login sessions).
   - **`AI_ENCRYPTION_KEY`**: **Critical** Fernet key used to encrypt/decrypt saved BYOK OpenAI API keys. Losing this key renders stored encrypted keys unreadable (users would need to re-enter their BYOK keys).

> **Security warning:** Never commit `.env`, `.backup`, or `storage/` directories into Git or unencrypted public cloud buckets. Store configuration and database backups together in an encrypted offline or private backup vault.

---

## 2. Database Backup (`pg_dump`)

Ensure PostgreSQL 19 client tools match the database server (`port 5433`, database `documate_ai`).

```powershell
# Custom-format compressed archive (recommended — preserves schema, data, indexes, and constraints)
pg_dump `
  --host=localhost `
  --port=5433 `
  --username=postgres `
  --format=custom `
  --no-owner `
  --no-acl `
  --file="backups/documate_ai_$(Get-Date -Format 'yyyyMMdd_HHmmss').backup" `
  documate_ai
```

Verify the backup archive is readable and non-empty without modifying any database:

```powershell
pg_restore --list "backups/documate_ai_YYYYMMDD_HHMMSS.backup" | Select-Object -First 20
```

---

## 3. Document Storage & Configuration Backup

Back up the file storage directory and secrets **after** or alongside the database dump so database rows and UUID files stay synchronized:

```powershell
# Archive uploaded and generated PDFs
Compress-Archive -Path "D:\Documated AI\backend\storage" -DestinationPath "backups/storage_$(Get-Date -Format 'yyyyMMdd_HHmmss').zip"
```

Store `backend/.env` separately using password-protected/encrypted storage (e.g., encrypted BitLocker volume, 1Password/Bitwarden secure note, or GPG-encrypted archive) — never alongside unencrypted logs.

---

## 4. Database & Storage Restoration Procedure

> **Safety rule:** Always test restores against a **staging/temporary database** first. Never run destructive commands against the live database without a verified pre-restore backup.

### Step A — Create a clean target database

```powershell
createdb --host=localhost --port=5433 --username=postgres documate_ai_restore
```

### Step B — Restore schema and rows

```powershell
pg_restore `
  --host=localhost `
  --port=5433 `
  --username=postgres `
  --dbname=documate_ai_restore `
  --no-owner `
  --no-acl `
  "backups/documate_ai_YYYYMMDD_HHMMSS.backup"
```

### Step C — Verify Alembic head and document integrity

```powershell
cd "D:\Documated AI\backend"
.\.venv\Scripts\alembic.exe current
```

Expected current head (Phase 15+): `20261228_0008 (head)`.

### Step D — Restore files & configuration

1. Extract the archived `storage/` folder back into `backend/storage/` so every `Document.storage_path` exists on disk.
2. Restore `backend/.env` preserving the original `AI_ENCRYPTION_KEY` so existing encrypted BYOK credentials remain readable.
3. Restart the backend API and confirm `/api/v1/health` returns healthy DB status.

---

## 5. Pre-Migration Backup Policy

Existing phase checkpoint backups in the project root (such as `documate_ai_before_phase11.backup`, `documate_ai_before_phase14_task2.backup`, and `documate_ai_before_phase15_migration.backup`) are historical pre-migration safety snapshots. **Never overwrite, truncate, or delete historical backups** until a newer verified restore checkpoint is confirmed.

---

## 6. Cloud Production Backups & Maintenance (Supabase + Render + Vercel)

### Supabase PostgreSQL Backups & Migrations
- Always take a `pg_dump` snapshot (or Supabase Dashboard backup) **before** running `alembic upgrade head` against Supabase:
  ```powershell
  pg_dump "<SUPABASE_SESSION_OR_DIRECT_DATABASE_URL>" --format=custom --no-owner --no-acl --file="backups/supabase_pre_migration_$(Get-Date -Format 'yyyyMMdd_HHmmss').backup"
  ```
- Keep **Point-in-Time Recovery (PITR)** / scheduled Supabase backups enabled in Supabase Dashboard when available on your plan.
- Run Alembic migrations via **Session Pooler (`port 5432`)** or **Direct connection**, never through PgBouncer transaction pooler (`port 6543`).

### Encryption Key & Secret Preservation
- Store `AI_ENCRYPTION_KEY` and `SECRET_KEY` in an offline encrypted password vault immediately upon generation.
- **Never rotate `AI_ENCRYPTION_KEY`** without first decrypting/re-encrypting stored user BYOK keys; losing it invalidates all saved OpenAI keys.

### Supabase Storage Backups & Render Free Ephemeral Filesystem
- On **Render Free**, local container storage is ephemeral; configure `DOCUMENT_STORAGE_BACKEND=supabase` (`documate-documents` private bucket) so uploaded and generated PDFs survive Render restarts/deploys.
- Back up private PDF files periodically by syncing objects from your local archive (`backend/storage/documents/`) or downloading objects from `documate-documents` via authenticated backend scripts into encrypted local backups alongside your PostgreSQL `pg_dump` snapshot.
- If migrating back from local disk or recovering a new Supabase project, re-run `.\backend\.venv\Scripts\python.exe -m scripts.migrate_local_pdfs_to_supabase` cleanly to restore missing PDFs matching DB `storage_path` records.
- For code rollbacks: re-deploy the prior verified Git commit on Vercel (**Deployments -> Promote / Instant Rollback**) and Render (**Events / Manual Deploy -> Prior Commit**). Schema rollbacks should prefer restoring the pre-migration `pg_dump` archive over destructive `alembic downgrade` operations on live data.
