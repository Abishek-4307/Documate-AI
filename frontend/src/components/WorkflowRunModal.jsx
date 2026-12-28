import { useEffect, useState } from "react";
import {
  AlertCircle,
  FileText,
  Info,
  Loader2,
  Play,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { getResearchSession, listResearchSessions } from "../services/api";
import { STEP_TYPE_LABEL_MAP } from "../utils/workflowValidation";
import Button from "./Button";

export default function WorkflowRunModal({
  workflow,
  isExecuting = false,
  executeError = "",
  isByokBlocked = false,
  onCancel,
  onConfirmRun,
}) {
  const [sessions, setSessions] = useState([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState("");

  const [sessionDocs, setSessionDocs] = useState([]);
  const [isLoadingSessionDocs, setIsLoadingSessionDocs] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState([]);

  const [stopOnFailure, setStopOnFailure] = useState(
    workflow?.configuration?.stop_on_failure ?? true
  );
  const [maxRetries, setMaxRetries] = useState(
    workflow?.configuration?.max_retries ?? 0
  );
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadSessions() {
      setIsLoadingSessions(true);
      setSessionsError("");
      try {
        const res = await listResearchSessions({
          page: 1,
          pageSize: 50,
          status: "active",
        });
        if (cancelled) return;
        const items = res?.items || [];
        setSessions(items);
        if (items.length > 0) {
          setSelectedSessionId(items[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setSessionsError(
            err?.message || "Unable to load your active research sessions."
          );
        }
      } finally {
        if (!cancelled) setIsLoadingSessions(false);
      }
    }
    loadSessions();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedSessionId) {
      setSessionDocs([]);
      setSelectedDocIds([]);
      return;
    }
    let cancelled = false;
    async function loadDetail() {
      setIsLoadingSessionDocs(true);
      try {
        const detail = await getResearchSession(selectedSessionId);
        if (cancelled) return;
        setSessionDocs(detail?.documents || []);
        setSelectedDocIds([]);
      } catch {
        if (!cancelled) {
          setSessionDocs([]);
        }
      } finally {
        if (!cancelled) setIsLoadingSessionDocs(false);
      }
    }
    loadDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedSessionId]);

  if (!workflow) return null;

  function toggleDoc(docId) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  function handleRunSubmit(e) {
    e.preventDefault();
    if (isExecuting || isByokBlocked) return;
    setValidationError("");

    if (!workflow.is_enabled) {
      setValidationError(
        "Enable this workflow before executing it."
      );
      return;
    }
    if (!selectedSessionId) {
      setValidationError(
        "Select an active Multi-Document Research Session to run this workflow against."
      );
      return;
    }

    const payload = {
      research_session_id: selectedSessionId,
      stop_on_failure: Boolean(stopOnFailure),
      max_retries: Number(maxRetries),
    };
    if (selectedDocIds.length > 0) {
      payload.document_ids = selectedDocIds;
    }

    onConfirmRun?.(workflow.id, payload);
  }

  const orderedSteps = [...(workflow.steps || [])].sort(
    (a, b) => a.step_order - b.step_order
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-workflow-modal-title"
      onClick={() => !isExecuting && onCancel?.()}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="run-workflow-modal-title"
              className="text-lg font-bold text-slate-900"
            >
              Confirm Workflow Execution
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Workflow: <strong className="text-slate-800">{workflow.name}</strong> ({orderedSteps.length} sequential step(s))
            </p>
          </div>
          <button
            type="button"
            disabled={isExecuting}
            onClick={onCancel}
            aria-label="Close run modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleRunSubmit}
          className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
        >
          {/* Ordered Step Plan Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <p className="text-xs font-semibold text-slate-700">
              Execution Sequence Preview
            </p>
            <ol className="mt-2 flex flex-wrap gap-2">
              {orderedSteps.map((st) => (
                <li
                  key={st.step_key}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                >
                  <span className="font-bold text-blue-600">{st.step_order}.</span>
                  <span className="font-semibold text-slate-800">{st.name}</span>
                  <span className="text-[10px] text-slate-500">
                    ({STEP_TYPE_LABEL_MAP[st.step_type] || st.step_type})
                  </span>
                </li>
              ))}
            </ol>
          </div>

          {/* Target Research Session Selection */}
          <div>
            <label
              htmlFor="run-wf-session-select"
              className="block text-xs font-semibold text-slate-700"
            >
              Target Research Session *
            </label>
            {isLoadingSessions ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
                <span>Loading active research sessions...</span>
              </div>
            ) : sessionsError ? (
              <div
                role="alert"
                className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                {sessionsError}
              </div>
            ) : sessions.length === 0 ? (
              <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">
                  No active Multi-Document Research Sessions found.
                </p>
                <p className="mt-1">
                  Create a research session with 2–10 PDFs first, then run workflows against it.
                </p>
                <Link
                  to="/tools/ai-research"
                  className="mt-2 inline-block font-semibold text-blue-700 underline hover:text-blue-900"
                >
                  Open Research Workspace
                </Link>
              </div>
            ) : (
              <select
                id="run-wf-session-select"
                value={selectedSessionId}
                disabled={isExecuting}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.document_count} PDFs)
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Optional Document Subset */}
          {selectedSessionId && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Document Scope for This Run (Optional — leave unchecked for all session PDFs)
                </span>
                {selectedDocIds.length > 0 && (
                  <button
                    type="button"
                    disabled={isExecuting}
                    onClick={() => setSelectedDocIds([])}
                    className="text-xs font-medium text-blue-600 hover:text-blue-800"
                  >
                    Use All ({sessionDocs.length})
                  </button>
                )}
              </div>

              {isLoadingSessionDocs ? (
                <p className="mt-2 text-xs text-slate-500">
                  Loading attached session PDFs...
                </p>
              ) : (
                <div className="mt-2 grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {sessionDocs.map((doc) => {
                    const checked = selectedDocIds.includes(doc.document_id);
                    return (
                      <label
                        key={doc.document_id}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                          checked
                            ? "border-blue-500 bg-blue-50 text-blue-900"
                            : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={isExecuting}
                          checked={checked}
                          onChange={() => toggleDoc(doc.document_id)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <FileText className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
                        <span className="truncate">{doc.original_filename}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Runtime Execution Overrides */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="run-wf-retries"
                className="block text-xs font-semibold text-slate-700"
              >
                Transient Error Retries
              </label>
              <select
                id="run-wf-retries"
                value={maxRetries}
                disabled={isExecuting}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
              >
                <option value={0}>0 retries</option>
                <option value={1}>1 retry on 503/504</option>
              </select>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  disabled={isExecuting}
                  checked={Boolean(stopOnFailure)}
                  onChange={(e) => setStopOnFailure(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Stop remaining steps on failure</span>
              </label>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-950">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            <span>
              This workflow executes <strong>synchronously</strong> step by step during this request using your saved BYOK key (within backend time, AI call, and concurrency limits). Multi-step pipelines may take up to a minute or two.
            </span>
          </div>

          {(validationError || executeError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{validationError || executeError}</span>
            </div>
          )}

          {isExecuting && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-xs text-violet-950"
            >
              <Loader2
                className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-violet-700"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">
                  Executing Workflow Pipeline Sequentially...
                </p>
                <p className="mt-0.5 text-violet-800">
                  Please wait for the backend to complete each configured step and return the execution summary.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancel}
              disabled={isExecuting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={
                isExecuting ||
                isByokBlocked ||
                !workflow.is_enabled ||
                sessions.length === 0
              }
            >
              {isExecuting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Running Workflow...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Confirm & Run Workflow</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
