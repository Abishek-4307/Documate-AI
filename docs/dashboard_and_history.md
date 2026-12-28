# User Dashboard, Advanced Document Library, Folders & History (Phase 15)

DocuMate AI provides a personal-use dashboard, folder/favorites document organization, advanced filtering/search/sorting, unified AI activity history, and a chronological activity timeline.

---

## 1. Database Schema (`20261228_0008`)

Migration [20261228_0008_add_dashboard_folders_favorites_activity.py](file:///d:/Documated%20AI/backend/alembic/versions/20261228_0008_add_dashboard_folders_favorites_activity.py) (`down_revision="20261227_0007"`) adds:

- **`document_folders`**: User-owned folders (`id`, `user_id`, `name`, `created_at`, `updated_at`) with `UniqueConstraint("user_id", "name")`. Deleting a folder safely sets `documents.folder_id = NULL` so documents move back to Root Library rather than being deleted.
- **`user_activity_logs`**: Privacy-safe persistent audit log strictly for events not already derived from domain tables (`document_renamed`, `document_deleted`, `pdf_edited`, `pdf_converted`, `pdf_organized`, `pdf_compressed`, `pdf_secured`, `ocr_searchable_pdf`, `folder_*`). Foreign key `document_id` uses `ON DELETE SET NULL`.
- **`documents` extensions**: `folder_id` (`ON DELETE SET NULL`), `is_favorite` (`false`), `is_generated` (`false`), `source_tool` (`nullable`).

---

## 2. Backend Endpoints

All routes enforce `get_current_user` authentication and strict `current_user.id` ownership checks:

### Dashboard & History (`/api/v1/dashboard`)
- `GET /api/v1/dashboard/overview`: Aggregated personal counts (uploaded PDFs, generated PDFs, processed PDFs, favorites, folders, research sessions, workflow summary), recent documents, recent AI activities, recent research sessions, and recent timeline events.
- `GET /api/v1/dashboard/ai-history`: Paginated unified AI history integrating `chat_sessions`, `research_sessions`, `research_messages(role='report')`, `translation_history_records`, and `workflow_executions` cleanly without duplicating underlying domain data (`activity_type`, `sort_order`, `page`, `page_size`).
- `GET /api/v1/dashboard/timeline`: Paginated chronological timeline merging derived domain records with explicit `user_activity_logs` (`category`, `sort_order`, `page`, `page_size`).

### Advanced Document Management & Folders (`/api/v1/documents` & `/api/v1/folders`)
- `GET /api/v1/documents/`: Extended with `search`, `file_type`, `origin`, `favorites_only`, `folder_id`, `root_only`, `date_from`, `date_to`, `sort_by`, and `sort_order`.
- `PATCH /api/v1/documents/{document_id}`: Safe filename rename (with path-traversal sanitization and `document_renamed` activity logging), favorite toggle, and folder assignment.
- `POST` / `DELETE /api/v1/documents/{document_id}/favorite`: Convenience favorite toggles.
- `GET /api/v1/folders`, `POST /api/v1/folders`, `PATCH /api/v1/folders/{folder_id}`, `DELETE /api/v1/folders/{folder_id}`, `POST /api/v1/folders/root/documents`, `POST /api/v1/folders/{folder_id}/documents`: Folder CRUD & safe bulk document moves.

---

## 3. Frontend Workspaces

- **`/dashboard` ([DashboardPage.jsx](file:///d:/Documated%20AI/frontend/src/pages/DashboardPage.jsx))**: Personal overview greeting, statistics cards, quick PDF tool launchpad, recent documents, recent research workspaces, workflow execution summary, recent AI activities, and timeline preview.
- **`/documents` ([MyDocumentsPage.jsx](file:///d:/Documated%20AI/frontend/src/pages/MyDocumentsPage.jsx))**: Searchable, filterable, sortable library with [DocumentFoldersSidebar.jsx](file:///d:/Documated%20AI/frontend/src/components/DocumentFoldersSidebar.jsx), favorites filtering, inline rename, folder assignment, [PdfPreviewModal.jsx](file:///d:/Documated%20AI/frontend/src/components/PdfPreviewModal.jsx), metadata inspection, download, and confirmation-guarded deletion.
- **`/history` ([ActivityHistoryPage.jsx](file:///d:/Documated%20AI/frontend/src/pages/ActivityHistoryPage.jsx))**: Unified AI Activity History and Chronological Activity Timeline with type/category filtering, sorting, pagination, and workspace links.
