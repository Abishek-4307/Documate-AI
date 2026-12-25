import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  clearTranslationHistory,
  deleteTranslationHistoryItem,
  downloadDocument,
  getTranslationHistoryDetail,
  getTranslationHistoryPreferences,
  listDocuments,
  listTranslationHistory,
  updateTranslationHistoryPreferences,
} from "../services/api";
import Button from "./Button";

const OPERATION_LABELS = {
  translation: "PDF Translation",
  translated_pdf: "Translated PDF",
  contextual_analysis: "Contextual Analysis",
  cross_language_analysis: "Cross-language Analysis",
};

const STATUS_BADGE_CLASSES = {
  completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  partial: "border-amber-200 bg-amber-50 text-amber-800",
  failed: "border-rose-200 bg-rose-50 text-rose-800",
};

export default function TranslationHistoryPanel({
  refreshSignal = 0,
  onRestoreRecord,
}) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [operationType, setOperationType] = useState("");
  const [documentFilter, setDocumentFilter] = useState("");
  const [sortOrder, setSortOrder] = useState("desc");
  const [userDocuments, setUserDocuments] = useState([]);

  const [historyEnabled, setHistoryEnabled] = useState(true);
  const [retentionNote, setRetentionNote] = useState("");
  const [prefBusy, setPrefBusy] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionStatus, setActionStatus] = useState("");
  const [restoringId, setRestoringId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState(null);

  const loadHistory = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const [historyData, prefData] = await Promise.all([
        listTranslationHistory({
          page,
          pageSize: 10,
          operationType: operationType || undefined,
          documentId: documentFilter || undefined,
          sortOrder,
        }),
        getTranslationHistoryPreferences(),
      ]);
      setItems(historyData.items || []);
      setTotal(historyData.total || 0);
      setTotalPages(historyData.total_pages || 0);
      setHistoryEnabled(
        prefData?.history_enabled ?? historyData.history_enabled ?? true
      );
      setRetentionNote(prefData?.retention_note || "");
    } catch (err) {
      setError(err?.message || "Unable to load translation history.");
    } finally {
      setIsLoading(false);
    }
  }, [page, operationType, documentFilter, sortOrder]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory, refreshSignal]);

  useEffect(() => {
    listDocuments({ page: 1, pageSize: 50 })
      .then((res) => setUserDocuments(res.items || []))
      .catch(() => setUserDocuments([]));
  }, [refreshSignal]);

  async function handleTogglePreference() {
    if (prefBusy) return;
    setPrefBusy(true);
    setError("");
    setActionStatus("");
    try {
      const updated = await updateTranslationHistoryPreferences(!historyEnabled);
      setHistoryEnabled(updated.history_enabled);
      setRetentionNote(updated.retention_note);
      setActionStatus(
        updated.history_enabled
          ? "History recording enabled for future operations."
          : "History recording disabled. Existing saved records were kept."
      );
    } catch (err) {
      setError(err?.message || "Unable to update history recording preference.");
    } finally {
      setPrefBusy(false);
    }
  }

  async function handleRestore(item) {
    setRestoringId(item.id);
    setError("");
    setActionStatus("");
    try {
      const detail = await getTranslationHistoryDetail(item.id);
      setSelectedDetail(detail);
      if (detail.result && detail.operation_type !== "translated_pdf") {
        onRestoreRecord?.(detail);
      }
      setActionStatus(
        `Loaded saved ${OPERATION_LABELS[detail.operation_type] || "record"} from history.`
      );
    } catch (err) {
      setError(err?.message || "Unable to retrieve saved history record.");
    } finally {
      setRestoringId("");
    }
  }

  async function handleDeleteOne(historyId) {
    setDeletingId(historyId);
    setError("");
    setActionStatus("");
    try {
      await deleteTranslationHistoryItem(historyId);
      if (selectedDetail?.id === historyId) {
        setSelectedDetail(null);
      }
      setActionStatus("Deleted history record.");
      await loadHistory();
    } catch (err) {
      setError(err?.message || "Unable to delete history record.");
    } finally {
      setDeletingId("");
    }
  }

  async function handleClearAll() {
    setDeletingId("all");
    setError("");
    setActionStatus("");
    try {
      const res = await clearTranslationHistory();
      setConfirmClearAll(false);
      setSelectedDetail(null);
      setPage(1);
      setActionStatus(res.message || "Cleared translation history.");
      await loadHistory();
    } catch (err) {
      setError(err?.message || "Unable to clear translation history.");
    } finally {
      setDeletingId("");
    }
  }

  async function handleDownloadGenerated(item) {
    if (!item.translated_document_available || !item.translated_document_id) return;
    setError("");
    try {
      const filename =
        item.settings?.output_filename || `translated_${item.source_filename || "document.pdf"}`;
      await downloadDocument(item.translated_document_id, filename);
    } catch (err) {
      setError(err?.message || "Unable to download generated PDF.");
    }
  }

  return (
    <div className="space-y-5">
      {/* Preferences Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Translation &amp; Analysis History
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              {retentionNote ||
                "Save completed translations and analyses so you can review them later without rerunning AI calls."}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={historyEnabled}
                onChange={handleTogglePreference}
                disabled={prefBusy}
                aria-label="Enable history recording"
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>
                {historyEnabled ? "History Recording On" : "History Recording Off"}
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Filters & Clear Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor="hist-op-filter" className="block text-xs font-semibold text-slate-700">
              Operation Type
            </label>
            <select
              id="hist-op-filter"
              value={operationType}
              onChange={(e) => {
                setOperationType(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">All Operations</option>
              <option value="translation">PDF Translation</option>
              <option value="translated_pdf">Translated PDF</option>
              <option value="contextual_analysis">Contextual Analysis</option>
              <option value="cross_language_analysis">Cross-language Analysis</option>
            </select>
          </div>

          <div>
            <label htmlFor="hist-doc-filter" className="block text-xs font-semibold text-slate-700">
              Document Filter
            </label>
            <select
              id="hist-doc-filter"
              value={documentFilter}
              onChange={(e) => {
                setDocumentFilter(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">All Documents</option>
              {userDocuments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.original_filename}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="hist-sort-order" className="block text-xs font-semibold text-slate-700">
              Sort Order
            </label>
            <select
              id="hist-sort-order"
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="desc">Newest First</option>
              <option value="asc">Oldest First</option>
            </select>
          </div>

          <div className="flex items-end justify-end gap-2">
            <Button variant="outline" size="sm" onClick={loadHistory} disabled={isLoading}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>

            {total > 0 && !confirmClearAll && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmClearAll(true)}
                className="border-rose-200 text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear All</span>
              </Button>
            )}
          </div>
        </div>

        {confirmClearAll && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            <span>
              Delete all {total} saved history record(s)? Your PDF files in My Documents will not be deleted.
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmClearAll(false)}
                disabled={deletingId === "all"}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleClearAll}
                disabled={deletingId === "all"}
                className="bg-rose-600 hover:bg-rose-700"
              >
                Confirm Clear All
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {actionStatus && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{actionStatus}</span>
          </div>
        )}
      </div>

      {/* Deleted-document warnings from restored detail */}
      {selectedDetail?.availability_warnings?.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
        >
          <p className="font-semibold">Document Availability Notice:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {selectedDetail.availability_warnings.map((w, idx) => (
              <li key={`av-warn-${idx}`}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* List */}
      {isLoading ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-600"
        >
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
          <span>Loading translation history...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <Clock className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            No history records found
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Run a translation or document analysis to populate your personal history log.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <article
              key={item.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700">
                    {OPERATION_LABELS[item.operation_type] || item.operation_type}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      STATUS_BADGE_CLASSES[item.status] || STATUS_BADGE_CLASSES.partial
                    }`}
                  >
                    {item.status}
                  </span>
                  {item.source_language && (
                    <span className="text-xs text-slate-600">
                      {item.source_language}
                      {item.target_language ? ` → ${item.target_language}` : ""}
                      {item.analysis_language ? ` → ${item.analysis_language}` : ""}
                    </span>
                  )}
                </div>

                <p className="truncate text-sm font-semibold text-slate-900">
                  {item.source_filename || "Document record"}
                </p>

                <p className="text-xs text-slate-500">
                  {new Date(item.created_at).toLocaleString()}
                  {item.model_used ? ` • ${item.model_used}` : ""}
                </p>

                {item.error_message && (
                  <p className="text-xs text-rose-700">Error: {item.error_message}</p>
                )}

                {!item.source_document_available && item.operation_type !== "cross_language_analysis" && (
                  <p className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Source PDF no longer in library
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {item.has_result && item.operation_type !== "translated_pdf" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRestore(item)}
                    disabled={restoringId === item.id}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{restoringId === item.id ? "Restoring..." : "Restore Result"}</span>
                  </Button>
                )}

                {item.translated_document_available && item.download_url && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleDownloadGenerated(item)}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download PDF</span>
                  </Button>
                )}

                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Delete history record ${item.id}`}
                  onClick={() => handleDeleteOne(item.id)}
                  disabled={deletingId === item.id}
                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </Button>
              </div>
            </article>
          ))}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs">
              <span className="text-slate-600">
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages || isLoading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
