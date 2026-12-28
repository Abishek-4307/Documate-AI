import { useState } from "react";
import {
  AlertCircle,
  Archive,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileText,
  FolderPlus,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Button from "./Button";

function formatShortDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export default function ResearchSessionList({
  sessions = [],
  total = 0,
  page = 1,
  totalPages = 0,
  statusFilter = "all",
  activeSessionId = "",
  isLoading = false,
  error = "",
  deletingSessionId = "",
  updatingSessionId = "",
  onFilterChange,
  onPageChange,
  onRefresh,
  onOpenNewSession,
  onSelectSession,
  onRenameSession,
  onToggleArchiveSession,
  onDeleteSession,
}) {
  const [confirmDeleteSession, setConfirmDeleteSession] = useState(null);
  const [editingSessionId, setEditingSessionId] = useState("");
  const [draftTitle, setDraftTitle] = useState("");

  function beginRename(session, event) {
    event.stopPropagation();
    setEditingSessionId(session.id);
    setDraftTitle(session.title || "");
  }

  async function saveRename(sessionId, event) {
    event.preventDefault();
    event.stopPropagation();
    const cleaned = draftTitle.trim();
    if (!cleaned) return;
    const ok = await onRenameSession?.(sessionId, cleaned);
    if (ok !== false) {
      setEditingSessionId("");
      setDraftTitle("");
    }
  }

  async function confirmDelete() {
    if (!confirmDeleteSession) return;
    const targetId = confirmDeleteSession.id;
    const ok = await onDeleteSession?.(targetId);
    if (ok !== false) {
      setConfirmDeleteSession(null);
    }
  }

  return (
    <aside className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Research Sessions
            </h2>
            <p className="text-xs text-slate-500">
              {total} saved {total === 1 ? "workspace" : "workspaces"}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Refresh research sessions"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onOpenNewSession}
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New</span>
            </Button>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="mt-3 flex gap-1.5 rounded-xl bg-slate-100 p-1">
          {[
            { id: "all", label: "All" },
            { id: "active", label: "Active" },
            { id: "archived", label: "Archived" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onFilterChange?.(tab.id)}
              className={`flex-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
                statusFilter === tab.id
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 p-3">
        {isLoading && sessions.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading sessions...</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
              Retry
            </Button>
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center">
            <p className="text-xs font-semibold text-slate-700">
              No research sessions yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Select 2–10 PDFs to start analyzing, asking cross-document questions, or generating PDF reports.
            </p>
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenNewSession}
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create First Session</span>
              </Button>
            </div>
          </div>
        ) : (
          <ul className="space-y-2">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              const isEditing = editingSessionId === session.id;
              const isBusy =
                deletingSessionId === session.id ||
                updatingSessionId === session.id;

              return (
                <li key={session.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectSession?.(session.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectSession?.(session.id);
                      }
                    }}
                    className={`group rounded-xl border p-3 transition-all ${
                      isActive
                        ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => saveRename(session.id, e)}
                        onClick={(e) => e.stopPropagation()}
                        className="space-y-2"
                      >
                        <input
                          type="text"
                          value={draftTitle}
                          maxLength={200}
                          autoFocus
                          onChange={(e) => setDraftTitle(e.target.value)}
                          aria-label="Session title"
                          className="w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingSessionId("")}
                            className="rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={!draftTitle.trim() || isBusy}
                            className="rounded bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            Save
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p
                              className="truncate text-sm font-semibold text-slate-900"
                              title={session.title}
                            >
                              {session.title}
                            </p>
                            {session.status === "archived" && (
                              <span className="mt-1 inline-block rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 uppercase">
                                Archived
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => beginRename(session, e)}
                              aria-label={`Rename ${session.title}`}
                              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleArchiveSession?.(session);
                              }}
                              disabled={isBusy}
                              aria-label={
                                session.status === "archived"
                                  ? `Restore ${session.title}`
                                  : `Archive ${session.title}`
                              }
                              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteSession(session);
                              }}
                              disabled={isBusy}
                              aria-label={`Delete ${session.title}`}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            {session.document_count} PDFs
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MessageSquareText className="h-3 w-3" aria-hidden="true" />
                            {session.message_count} msgs
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatShortDate(session.last_activity_at)}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2.5 text-xs text-slate-600">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange?.(page - 1)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Prev</span>
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange?.(page + 1)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium hover:bg-slate-100 disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Confirmation Dialog for Session Deletion */}
      {confirmDeleteSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-session-title"
          onClick={() => setConfirmDeleteSession(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="confirm-delete-session-title"
              className="text-base font-bold text-slate-900"
            >
              Delete Research Session?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Are you sure you want to delete{" "}
              <span className="font-semibold text-slate-900">
                &ldquo;{confirmDeleteSession.title}&rdquo;
              </span>
              ? This removes its research messages and report history links, while keeping your original PDFs safely stored in My Documents.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDeleteSession(null)}
                disabled={Boolean(deletingSessionId)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={confirmDelete}
                disabled={Boolean(deletingSessionId)}
                className="bg-rose-600 hover:bg-rose-700"
              >
                {deletingSessionId ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  "Delete Session"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
