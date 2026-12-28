import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  History,
  Loader2,
  RefreshCw,
  StopCircle,
  XCircle,
} from "lucide-react";
import { downloadDocument } from "../services/api";
import {
  STEP_TYPE_LABEL_MAP,
  formatDurationMs,
} from "../utils/workflowValidation";
import Button from "./Button";

const STATUS_BADGE = {
  completed: {
    label: "Completed",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  partially_completed: {
    label: "Partially Completed",
    cls: "border-amber-200 bg-amber-50 text-amber-800",
  },
  running: {
    label: "Running",
    cls: "border-blue-200 bg-blue-50 text-blue-800",
  },
  pending: {
    label: "Pending",
    cls: "border-slate-200 bg-slate-100 text-slate-700",
  },
  failed: {
    label: "Failed",
    cls: "border-rose-200 bg-rose-50 text-rose-800",
  },
  cancelled: {
    label: "Cancelled",
    cls: "border-slate-300 bg-slate-100 text-slate-700",
  },
  skipped: {
    label: "Skipped",
    cls: "border-slate-200 bg-slate-100 text-slate-500",
  },
};

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function WorkflowExecutionHistoryPanel({
  executions = [],
  total = 0,
  page = 1,
  totalPages = 0,
  statusFilter = "",
  workflowFilterId = "",
  workflowsMap = {},
  selectedExecution = null,
  isLoading = false,
  isLoadingDetail = false,
  isCancellingId = "",
  error = "",
  onFilterStatusChange,
  onClearWorkflowFilter,
  onPageChange,
  onRefreshList,
  onSelectExecution,
  onCloseExecutionDetail,
  onRefreshExecutionDetail,
  onCancelExecution,
  onReturnToDashboard,
}) {
  const [confirmCancelExec, setConfirmCancelExec] = useState(null);
  const [downloadingDocId, setDownloadingDocId] = useState("");
  const [downloadError, setDownloadError] = useState("");

  async function handleDownloadStepDoc(docId, fallbackName) {
    if (!docId || downloadingDocId) return;
    setDownloadingDocId(docId);
    setDownloadError("");
    try {
      await downloadDocument(docId, fallbackName || "workflow_report.pdf");
    } catch (err) {
      setDownloadError(
        err?.message || "Unable to download the workflow output document."
      );
    } finally {
      setDownloadingDocId("");
    }
  }

  async function handleConfirmCancel() {
    if (!confirmCancelExec) return;
    const id = confirmCancelExec.id;
    const ok = await onCancelExecution?.(id);
    if (ok !== false) {
      setConfirmCancelExec(null);
    }
  }

  // Detail View
  if (selectedExecution) {
    const badge =
      STATUS_BADGE[selectedExecution.status] || STATUS_BADGE.pending;
    const duration = formatDurationMs(
      selectedExecution.started_at,
      selectedExecution.completed_at
    );
    const isCancellable =
      selectedExecution.status === "pending" ||
      selectedExecution.status === "running";
    const sortedSteps = [...(selectedExecution.step_results || [])].sort(
      (a, b) => a.step_order - b.step_order
    );

    return (
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCloseExecutionDetail}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Executions</span>
            </Button>
            {onReturnToDashboard && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onReturnToDashboard}
              >
                <span>Back to Workflows</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoadingDetail}
              onClick={() => onRefreshExecutionDetail?.(selectedExecution.id)}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingDetail ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh Status</span>
            </Button>
            {isCancellable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isCancellingId === selectedExecution.id}
                onClick={() => setConfirmCancelExec(selectedExecution)}
                className="border-rose-200 text-rose-700 hover:bg-rose-50"
              >
                <StopCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel Execution</span>
              </Button>
            )}
          </div>
        </div>

        {(error || downloadError) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{downloadError || error}</span>
          </div>
        )}

        {/* Execution Summary Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}
                >
                  {badge.label}
                </span>
                {!selectedExecution.workflow_id && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                    Workflow Definition Deleted
                  </span>
                )}
                {!selectedExecution.session_available && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                    Source Session Unavailable
                  </span>
                )}
              </div>
              <h2 className="mt-2 text-lg font-bold text-slate-900">
                {selectedExecution.workflow_name}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-slate-500">
                Execution ID: {selectedExecution.id}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-600 sm:text-right">
              <span>
                Steps:{" "}
                <strong className="text-slate-900">
                  {selectedExecution.completed_steps} / {selectedExecution.total_steps}
                </strong>
                {selectedExecution.failed_steps > 0
                  ? ` (${selectedExecution.failed_steps} failed)`
                  : ""}
              </span>
              <span>
                Duration:{" "}
                <strong className="text-slate-900">{duration || "In progress"}</strong>
              </span>
              <span>Started: {formatDateTime(selectedExecution.started_at)}</span>
              <span>
                Completed: {formatDateTime(selectedExecution.completed_at)}
              </span>
            </div>
          </div>

          {selectedExecution.summary_text && (
            <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-800">
              {selectedExecution.summary_text}
            </p>
          )}

          {selectedExecution.error_message && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <XCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{selectedExecution.error_message}</span>
            </div>
          )}

          {Array.isArray(selectedExecution.availability_warnings) &&
            selectedExecution.availability_warnings.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {selectedExecution.availability_warnings.map((w, idx) => (
                  <div
                    key={`aw-${idx}`}
                    className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    <AlertTriangle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
        </div>

        {/* Ordered Execution Step Details */}
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            Execution Step Results ({sortedSteps.length})
          </h3>

          {sortedSteps.map((step) => {
            const stBadge = STATUS_BADGE[step.status] || STATUS_BADGE.pending;
            const stDuration = formatDurationMs(
              step.started_at,
              step.completed_at
            );
            const summaryObj = step.result_summary || null;
            const displaySummaryText =
              summaryObj?.answer_summary || summaryObj?.summary || "";
            const citations = Array.isArray(summaryObj?.citations)
              ? summaryObj.citations
              : [];
            const canDownloadPdf =
              step.generated_document_available && Boolean(step.output_document_id);

            return (
              <div
                key={step.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                      {step.step_order}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {STEP_TYPE_LABEL_MAP[step.step_type] || step.step_type}
                        </span>
                        <span className="font-mono text-xs text-slate-500">
                          ({step.step_key})
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${stBadge.cls}`}
                        >
                          {stBadge.label}
                        </span>
                        {step.retry_count > 0 && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            Retried {step.retry_count}x
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Started: {formatDateTime(step.started_at)} • Completed:{" "}
                        {formatDateTime(step.completed_at)}
                        {stDuration ? ` • ${stDuration}` : ""}
                      </p>
                    </div>
                  </div>

                  {step.output_document_id &&
                    (canDownloadPdf ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={downloadingDocId === step.output_document_id}
                        onClick={() =>
                          handleDownloadStepDoc(
                            step.output_document_id,
                            `${step.step_key}_report.pdf`
                          )
                        }
                      >
                        {downloadingDocId === step.output_document_id ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Download Generated PDF</span>
                      </Button>
                    ) : (
                      <span className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                        Output PDF Unavailable / Deleted
                      </span>
                    ))}
                </div>

                {step.error_message && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {step.error_message}
                  </div>
                )}

                {displaySummaryText && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="mb-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                      Step Output Summary
                    </p>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                      {displaySummaryText}
                    </p>
                    {summaryObj?.report_title && (
                      <p className="mt-2 text-[11px] text-slate-600">
                        Report Title: <strong>{summaryObj.report_title}</strong>
                        {typeof summaryObj.page_count === "number"
                          ? ` • ${summaryObj.page_count} page(s)`
                          : ""}
                      </p>
                    )}
                    {Array.isArray(summaryObj?.ready_document_ids) && (
                      <p className="mt-1 text-[11px] text-slate-600">
                        Ready documents: {summaryObj.ready_document_ids.length}
                      </p>
                    )}
                  </div>
                )}

                {citations.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-semibold text-slate-500">
                      Document References:
                    </span>
                    {citations.map((cit, idx) => (
                      <span
                        key={`${step.id}-cit-${idx}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700"
                      >
                        <FileText className="h-3 w-3 text-blue-600" aria-hidden="true" />
                        <span className="max-w-[160px] truncate">
                          {cit.document_filename}
                        </span>
                        <span className="text-slate-500">p.{cit.page_number}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Cancel Confirmation Dialog */}
        {confirmCancelExec && (
          <CancelExecutionModal
            execution={confirmCancelExec}
            isCancelling={Boolean(isCancellingId)}
            onClose={() => setConfirmCancelExec(null)}
            onConfirm={handleConfirmCancel}
          />
        )}
      </section>
    );
  }

  // List View
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Workflow Execution History ({total})
          </h2>
          <p className="text-xs text-slate-500">
            Execution records are retained safely even if a workflow definition or output PDF is later deleted.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {workflowFilterId && (
            <button
              type="button"
              onClick={onClearWorkflowFilter}
              className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              Filtered:{" "}
              {workflowsMap[workflowFilterId]?.name || "Selected Workflow"} ×
            </button>
          )}
          <label htmlFor="exec-status-filter" className="sr-only">
            Filter execution status
          </label>
          <select
            id="exec-status-filter"
            value={statusFilter}
            onChange={(e) => onFilterStatusChange?.(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
          >
            <option value="">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="partially_completed">Partially Completed</option>
            <option value="running">Running</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefreshList}
            disabled={isLoading}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {isLoading && executions.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
          <span>Loading execution history...</span>
        </div>
      ) : executions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <History className="mx-auto h-9 w-9 text-slate-400" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-bold text-slate-900">
            No Workflow Executions Recorded Yet
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Run any enabled workflow against a Multi-Document Research Session to see step results and outputs here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {executions.map((ex) => {
            const badge = STATUS_BADGE[ex.status] || STATUS_BADGE.pending;
            const dur = formatDurationMs(ex.started_at, ex.completed_at);
            const canCancel = ex.status === "pending" || ex.status === "running";

            return (
              <div
                key={ex.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-700">
                        {ex.completed_steps} / {ex.total_steps} steps
                      </span>
                      {dur && (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {dur}
                        </span>
                      )}
                      {!ex.workflow_id && (
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                          Deleted Workflow
                        </span>
                      )}
                    </div>

                    <h3 className="mt-1.5 truncate text-base font-bold text-slate-900">
                      {ex.workflow_name}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Started: {formatDateTime(ex.started_at)} • Completed:{" "}
                      {formatDateTime(ex.completed_at)}
                    </p>
                    {ex.error_message && (
                      <p className="mt-1.5 text-xs font-medium text-rose-700">
                        {ex.error_message}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {canCancel && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isCancellingId === ex.id}
                        onClick={() => setConfirmCancelExec(ex)}
                        className="border-rose-200 text-rose-700 hover:bg-rose-50"
                      >
                        <StopCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Cancel</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onSelectExecution?.(ex)}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>View Step Details</span>
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange?.(page - 1)}
              className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange?.(page + 1)}
              className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {confirmCancelExec && (
        <CancelExecutionModal
          execution={confirmCancelExec}
          isCancelling={Boolean(isCancellingId)}
          onClose={() => setConfirmCancelExec(null)}
          onConfirm={handleConfirmCancel}
        />
      )}
    </section>
  );
}

function CancelExecutionModal({
  execution,
  isCancelling,
  onClose,
  onConfirm,
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-cancel-exec-title"
      onClick={() => !isCancelling && onClose()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3
          id="confirm-cancel-exec-title"
          className="text-base font-bold text-slate-900"
        >
          Request Cooperative Cancellation?
        </h3>
        <p className="mt-2 text-sm text-slate-600">
          This signals cooperative cancellation for{" "}
          <strong className="text-slate-900">{execution.workflow_name}</strong>. Remaining queued steps will be cancelled before starting; any in-flight AI provider call already underway finishes cleanly before stopping.
        </p>
        <div className="mt-5 flex justify-end gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isCancelling}
          >
            Keep Running
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={isCancelling}
            onClick={onConfirm}
            className="bg-rose-600 hover:bg-rose-700"
          >
            {isCancelling ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Cancelling...</span>
              </>
            ) : (
              "Confirm Cancellation"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
