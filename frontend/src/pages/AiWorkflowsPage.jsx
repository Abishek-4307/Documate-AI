import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  Workflow,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";
import WorkflowBuilderPanel from "../components/WorkflowBuilderPanel";
import WorkflowExecutionHistoryPanel from "../components/WorkflowExecutionHistoryPanel";
import WorkflowRunModal from "../components/WorkflowRunModal";
import {
  cancelWorkflowExecution,
  createWorkflow,
  deleteWorkflow,
  disableWorkflow,
  enableWorkflow,
  executeWorkflow,
  getAiChatStatus,
  getWorkflow,
  getWorkflowExecution,
  listDocuments,
  listWorkflowExecutions,
  listWorkflows,
  updateWorkflow,
} from "../services/api";
import { STEP_TYPE_LABEL_MAP } from "../utils/workflowValidation";

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function AiWorkflowsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab =
    searchParams.get("tab") === "executions" ? "executions" : "workflows";

  const [activeTab, setActiveTab] = useState(initialTab);
  const [aiStatus, setAiStatus] = useState(null);
  const [availableDocuments, setAvailableDocuments] = useState([]);

  // Workflows dashboard state
  const [workflows, setWorkflows] = useState([]);
  const [workflowsTotal, setWorkflowsTotal] = useState(0);
  const [workflowsPage, setWorkflowsPage] = useState(1);
  const [workflowsTotalPages, setWorkflowsTotalPages] = useState(0);
  const [enabledFilter, setEnabledFilter] = useState("all"); // "all" | "enabled" | "disabled"
  const [isLoadingWorkflows, setIsLoadingWorkflows] = useState(true);
  const [workflowsError, setWorkflowsError] = useState("");

  // Builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState(null);
  const [isSavingWorkflow, setIsSavingWorkflow] = useState(false);
  const [builderSaveError, setBuilderSaveError] = useState("");

  // Action states
  const [togglingWorkflowId, setTogglingWorkflowId] = useState("");
  const [confirmDeleteWf, setConfirmDeleteWf] = useState(null);
  const [deletingWorkflowId, setDeletingWorkflowId] = useState("");

  // Run workflow modal state
  const [runTargetWorkflow, setRunTargetWorkflow] = useState(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [executeError, setExecuteError] = useState("");

  // Executions state
  const [executions, setExecutions] = useState([]);
  const [executionsTotal, setExecutionsTotal] = useState(0);
  const [executionsPage, setExecutionsPage] = useState(1);
  const [executionsTotalPages, setExecutionsTotalPages] = useState(0);
  const [execStatusFilter, setExecStatusFilter] = useState("");
  const [execWorkflowFilterId, setExecWorkflowFilterId] = useState("");
  const [isLoadingExecutions, setIsLoadingExecutions] = useState(false);
  const [executionsError, setExecutionsError] = useState("");
  const [selectedExecution, setSelectedExecution] = useState(null);
  const [isLoadingExecDetail, setIsLoadingExecDetail] = useState(false);
  const [cancellingExecId, setCancellingExecId] = useState("");

  const workflowsMap = useMemo(
    () => Object.fromEntries(workflows.map((w) => [w.id, w])),
    [workflows]
  );

  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      try {
        const [statusRes, docsRes] = await Promise.allSettled([
          getAiChatStatus(),
          listDocuments({ page: 1, pageSize: 100 }),
        ]);
        if (cancelled) return;
        if (statusRes.status === "fulfilled") {
          setAiStatus(statusRes.value);
        }
        if (docsRes.status === "fulfilled") {
          const pdfs = (docsRes.value?.items || []).filter(
            (doc) =>
              (!doc.mime_type || doc.mime_type === "application/pdf") &&
              (!doc.original_filename ||
                doc.original_filename.toLowerCase().endsWith(".pdf"))
          );
          setAvailableDocuments(pdfs);
        }
      } catch {
        // Defer handling to individual user operations
      }
    }
    loadMeta();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadWorkflows = useCallback(
    async ({ page = workflowsPage, filter = enabledFilter } = {}) => {
      setIsLoadingWorkflows(true);
      setWorkflowsError("");
      try {
        const isEnabledParam =
          filter === "enabled" ? true : filter === "disabled" ? false : undefined;
        const res = await listWorkflows({
          page,
          pageSize: 12,
          isEnabled: isEnabledParam,
        });
        setWorkflows(res.items || []);
        setWorkflowsTotal(res.total || 0);
        setWorkflowsPage(res.page || 1);
        setWorkflowsTotalPages(res.total_pages || 0);
      } catch (err) {
        setWorkflowsError(
          err?.message || "Unable to load your saved AI workflows."
        );
      } finally {
        setIsLoadingWorkflows(false);
      }
    },
    [workflowsPage, enabledFilter]
  );

  const loadExecutions = useCallback(
    async ({
      page = executionsPage,
      status = execStatusFilter,
      workflowId = execWorkflowFilterId,
    } = {}) => {
      setIsLoadingExecutions(true);
      setExecutionsError("");
      try {
        const res = await listWorkflowExecutions({
          page,
          pageSize: 15,
          status: status || undefined,
          workflowId: workflowId || undefined,
        });
        setExecutions(res.items || []);
        setExecutionsTotal(res.total || 0);
        setExecutionsPage(res.page || 1);
        setExecutionsTotalPages(res.total_pages || 0);
      } catch (err) {
        setExecutionsError(
          err?.message || "Unable to load workflow execution history."
        );
      } finally {
        setIsLoadingExecutions(false);
      }
    },
    [executionsPage, execStatusFilter, execWorkflowFilterId]
  );

  useEffect(() => {
    loadWorkflows({ page: 1, filter: "all" });
    loadExecutions({ page: 1, status: "", workflowId: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function switchTab(nextTab) {
    setActiveTab(nextTab);
    setBuilderOpen(false);
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (nextTab === "executions") {
          p.set("tab", "executions");
        } else {
          p.delete("tab");
        }
        return p;
      },
      { replace: true }
    );
  }

  async function handleOpenCreateBuilder() {
    setEditingWorkflow(null);
    setBuilderSaveError("");
    setBuilderOpen(true);
    setActiveTab("workflows");
  }

  async function handleOpenEditWorkflow(workflowSummary) {
    setBuilderSaveError("");
    setWorkflowsError("");
    try {
      const fresh = await getWorkflow(workflowSummary.id);
      setEditingWorkflow(fresh);
      setBuilderOpen(true);
      setActiveTab("workflows");
    } catch (err) {
      setWorkflowsError(
        err?.message || "Unable to open this workflow definition."
      );
    }
  }

  async function handleSaveWorkflow(payload) {
    setIsSavingWorkflow(true);
    setBuilderSaveError("");
    try {
      if (editingWorkflow) {
        await updateWorkflow(editingWorkflow.id, payload);
      } else {
        await createWorkflow(payload);
      }
      setBuilderOpen(false);
      setEditingWorkflow(null);
      await loadWorkflows({ page: 1, filter: enabledFilter });
    } catch (err) {
      setBuilderSaveError(
        err?.message || "Unable to save this workflow definition."
      );
    } finally {
      setIsSavingWorkflow(false);
    }
  }

  async function handleToggleEnabled(workflow) {
    if (togglingWorkflowId) return;
    setTogglingWorkflowId(workflow.id);
    setWorkflowsError("");
    try {
      const updated = workflow.is_enabled
        ? await disableWorkflow(workflow.id)
        : await enableWorkflow(workflow.id);
      setWorkflows((prev) =>
        prev.map((w) => (w.id === workflow.id ? updated : w))
      );
    } catch (err) {
      setWorkflowsError(
        err?.message || "Unable to update workflow enabled state."
      );
    } finally {
      setTogglingWorkflowId("");
    }
  }

  async function handleConfirmDeleteWorkflow() {
    if (!confirmDeleteWf || deletingWorkflowId) return;
    const targetId = confirmDeleteWf.id;
    setDeletingWorkflowId(targetId);
    setWorkflowsError("");
    try {
      await deleteWorkflow(targetId);
      setConfirmDeleteWf(null);
      await loadWorkflows({ page: workflowsPage, filter: enabledFilter });
      await loadExecutions({
        page: 1,
        status: execStatusFilter,
        workflowId: execWorkflowFilterId === targetId ? "" : execWorkflowFilterId,
      });
    } catch (err) {
      setWorkflowsError(err?.message || "Unable to delete workflow.");
    } finally {
      setDeletingWorkflowId("");
    }
  }

  async function handleConfirmRunWorkflow(workflowId, payload) {
    if (isExecuting) return;
    setIsExecuting(true);
    setExecuteError("");
    try {
      const executionResult = await executeWorkflow(workflowId, payload);
      setRunTargetWorkflow(null);
      setSelectedExecution(executionResult);
      setActiveTab("executions");
      await loadExecutions({
        page: 1,
        status: execStatusFilter,
        workflowId: execWorkflowFilterId,
      });
    } catch (err) {
      setExecuteError(
        err?.message || "Workflow execution failed before completion."
      );
    } finally {
      setIsExecuting(false);
    }
  }

  async function handleInspectExecution(executionItem) {
    setExecutionsError("");
    setIsLoadingExecDetail(true);
    try {
      const detail = await getWorkflowExecution(executionItem.id);
      setSelectedExecution(detail);
    } catch (err) {
      setExecutionsError(
        err?.message || "Unable to load execution step details."
      );
    } finally {
      setIsLoadingExecDetail(false);
    }
  }

  async function handleRefreshExecutionDetail(executionId) {
    setIsLoadingExecDetail(true);
    setExecutionsError("");
    try {
      const detail = await getWorkflowExecution(executionId);
      setSelectedExecution(detail);
      setExecutions((prev) =>
        prev.map((item) => (item.id === executionId ? detail : item))
      );
    } catch (err) {
      setExecutionsError(
        err?.message || "Unable to refresh execution status."
      );
    } finally {
      setIsLoadingExecDetail(false);
    }
  }

  async function handleCancelExecution(executionId) {
    if (cancellingExecId) return false;
    setCancellingExecId(executionId);
    setExecutionsError("");
    try {
      const updated = await cancelWorkflowExecution(executionId);
      setExecutions((prev) =>
        prev.map((item) => (item.id === executionId ? updated : item))
      );
      if (selectedExecution?.id === executionId) {
        setSelectedExecution(updated);
      }
      return true;
    } catch (err) {
      setExecutionsError(
        err?.message || "Unable to cancel this workflow execution."
      );
      return false;
    } finally {
      setCancellingExecId("");
    }
  }

  function handleViewWorkflowRuns(workflowId) {
    setExecWorkflowFilterId(workflowId);
    setSelectedExecution(null);
    setActiveTab("executions");
    loadExecutions({
      page: 1,
      status: execStatusFilter,
      workflowId,
    });
  }

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="Phase 14 Workflow Engine"
        title="AI Workflow Automation"
        description="Build repeatable multi-step AI pipelines—combining indexing, analysis, Q&A, deep reasoning, document comparison, and PDF report synthesis—and track every run in execution history."
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {isByokBlocked && (
          <div
            role="status"
            className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">
                  {!aiStatus.encryption_configured
                    ? "Server AI encryption key is not configured."
                    : "Your personal OpenAI API key (BYOK) is not configured yet."}
                </p>
                <p className="mt-0.5 text-xs text-amber-800">
                  Add your encrypted BYOK OpenAI key in AI Settings before executing workflows against your research sessions.
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Configure AI Key</span>
            </Button>
          </div>
        )}

        {/* Top Workspace Navigation Tabs */}
        <div className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center">
          <div
            role="tablist"
            aria-label="Workflow Workspace Sections"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "workflows"}
              onClick={() => switchTab("workflows")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === "workflows"
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Workflow className="h-4 w-4" aria-hidden="true" />
              <span>Saved Workflows ({workflowsTotal})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "executions"}
              onClick={() => {
                setSelectedExecution(null);
                switchTab("executions");
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === "executions"
                  ? "bg-white text-violet-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <History className="h-4 w-4" aria-hidden="true" />
              <span>Execution History ({executionsTotal})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleOpenCreateBuilder}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Workflow</span>
            </Button>
          </div>
        </div>

        {/* Main Content Area */}
        {activeTab === "workflows" ? (
          builderOpen ? (
            <WorkflowBuilderPanel
              initialWorkflow={editingWorkflow}
              availableDocuments={availableDocuments}
              isSaving={isSavingWorkflow}
              saveError={builderSaveError}
              onCancel={() => {
                if (!isSavingWorkflow) {
                  setBuilderOpen(false);
                  setEditingWorkflow(null);
                  setBuilderSaveError("");
                }
              }}
              onSave={handleSaveWorkflow}
            />
          ) : (
            <section className="space-y-4">
              {/* Dashboard Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1">
                  {[
                    { id: "all", label: "All Workflows" },
                    { id: "enabled", label: "Enabled" },
                    { id: "disabled", label: "Disabled" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setEnabledFilter(tab.id);
                        setWorkflowsPage(1);
                        loadWorkflows({ page: 1, filter: tab.id });
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        enabledFilter === tab.id
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => loadWorkflows()}
                  disabled={isLoadingWorkflows}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      isLoadingWorkflows ? "animate-spin" : ""
                    }`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </Button>
              </div>

              {workflowsError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                    aria-hidden="true"
                  />
                  <span>{workflowsError}</span>
                </div>
              )}

              {isLoadingWorkflows && workflows.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
                  <Loader2
                    className="h-5 w-5 animate-spin text-blue-600"
                    aria-hidden="true"
                  />
                  <span>Loading your saved workflows...</span>
                </div>
              ) : workflows.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                    <Workflow className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 text-base font-bold text-slate-900">
                    No AI Workflows Created Yet
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500">
                    Create a multi-step workflow combining indexing, analysis, deep reasoning, document comparison, and PDF report synthesis.
                  </p>
                  <div className="mt-5">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={handleOpenCreateBuilder}
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Create First Workflow</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {workflows.map((wf) => {
                    const orderedSteps = [...(wf.steps || [])].sort(
                      (a, b) => a.step_order - b.step_order
                    );
                    const isBusyToggle = togglingWorkflowId === wf.id;

                    return (
                      <article
                        key={wf.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition-all hover:border-slate-300"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                    wf.is_enabled
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                      : "border-slate-200 bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  <CheckCircle2
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {wf.is_enabled ? "Enabled" : "Disabled"}
                                  </span>
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                                  <Layers
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  {wf.step_count} step(s)
                                </span>
                              </div>

                              <h3 className="mt-2 truncate text-base font-bold text-slate-900">
                                {wf.name}
                              </h3>
                              {wf.description && (
                                <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                                  {wf.description}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Ordered Pipeline Pills */}
                          <div className="mt-4 flex flex-wrap items-center gap-1.5">
                            {orderedSteps.map((st, idx) => (
                              <span
                                key={st.id || st.step_key}
                                className="inline-flex items-center gap-1"
                              >
                                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700">
                                  {st.step_order}.{" "}
                                  {STEP_TYPE_LABEL_MAP[st.step_type] ||
                                    st.step_type}
                                </span>
                                {idx < orderedSteps.length - 1 && (
                                  <ArrowRight
                                    className="h-3 w-3 text-slate-400"
                                    aria-hidden="true"
                                  />
                                )}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              Created: {formatShortDate(wf.created_at)}
                            </span>
                            <span>Updated: {formatShortDate(wf.updated_at)}</span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={!wf.is_enabled}
                                onClick={() => {
                                  setExecuteError("");
                                  setRunTargetWorkflow(wf);
                                }}
                              >
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Run Workflow</span>
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenEditWorkflow(wf)}
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Edit</span>
                              </Button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleViewWorkflowRuns(wf.id)}
                                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Runs
                              </button>
                              <button
                                type="button"
                                disabled={isBusyToggle}
                                onClick={() => handleToggleEnabled(wf)}
                                aria-label={
                                  wf.is_enabled
                                    ? `Disable ${wf.name}`
                                    : `Enable ${wf.name}`
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {wf.is_enabled ? "Disable" : "Enable"}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteWf(wf)}
                                aria-label={`Delete ${wf.name}`}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {workflowsTotalPages > 1 && (
                <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                  <span>
                    Page {workflowsPage} of {workflowsTotalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={workflowsPage <= 1}
                      onClick={() => {
                        const p = workflowsPage - 1;
                        setWorkflowsPage(p);
                        loadWorkflows({ page: p, filter: enabledFilter });
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={workflowsPage >= workflowsTotalPages}
                      onClick={() => {
                        const p = workflowsPage + 1;
                        setWorkflowsPage(p);
                        loadWorkflows({ page: p, filter: enabledFilter });
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )
        ) : (
          <WorkflowExecutionHistoryPanel
            executions={executions}
            total={executionsTotal}
            page={executionsPage}
            totalPages={executionsTotalPages}
            statusFilter={execStatusFilter}
            workflowFilterId={execWorkflowFilterId}
            workflowsMap={workflowsMap}
            selectedExecution={selectedExecution}
            isLoading={isLoadingExecutions}
            isLoadingDetail={isLoadingExecDetail}
            isCancellingId={cancellingExecId}
            error={executionsError}
            onFilterStatusChange={(nextStatus) => {
              setExecStatusFilter(nextStatus);
              setExecutionsPage(1);
              loadExecutions({
                page: 1,
                status: nextStatus,
                workflowId: execWorkflowFilterId,
              });
            }}
            onClearWorkflowFilter={() => {
              setExecWorkflowFilterId("");
              setExecutionsPage(1);
              loadExecutions({
                page: 1,
                status: execStatusFilter,
                workflowId: "",
              });
            }}
            onPageChange={(nextPage) => {
              setExecutionsPage(nextPage);
              loadExecutions({
                page: nextPage,
                status: execStatusFilter,
                workflowId: execWorkflowFilterId,
              });
            }}
            onRefreshList={() =>
              loadExecutions({
                page: executionsPage,
                status: execStatusFilter,
                workflowId: execWorkflowFilterId,
              })
            }
            onSelectExecution={handleInspectExecution}
            onCloseExecutionDetail={() => setSelectedExecution(null)}
            onRefreshExecutionDetail={handleRefreshExecutionDetail}
            onCancelExecution={handleCancelExecution}
            onReturnToDashboard={() => {
              setSelectedExecution(null);
              switchTab("workflows");
            }}
          />
        )}
      </div>

      {/* Run Confirmation Modal */}
      {runTargetWorkflow && (
        <WorkflowRunModal
          workflow={runTargetWorkflow}
          isExecuting={isExecuting}
          executeError={executeError}
          isByokBlocked={isByokBlocked}
          onCancel={() => {
            if (!isExecuting) {
              setRunTargetWorkflow(null);
              setExecuteError("");
            }
          }}
          onConfirmRun={handleConfirmRunWorkflow}
        />
      )}

      {/* Delete Workflow Confirmation Modal */}
      {confirmDeleteWf && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-wf-title"
          onClick={() => !deletingWorkflowId && setConfirmDeleteWf(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="confirm-delete-wf-title"
              className="text-base font-bold text-slate-900"
            >
              Delete Workflow Definition?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Delete{" "}
              <strong className="text-slate-900">
                &ldquo;{confirmDeleteWf.name}&rdquo;
              </strong>
              ? Your past execution history, research sessions, and generated PDF reports will remain preserved safely.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDeleteWf(null)}
                disabled={Boolean(deletingWorkflowId)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleConfirmDeleteWorkflow}
                disabled={Boolean(deletingWorkflowId)}
                className="bg-rose-600 hover:bg-rose-700"
              >
                {deletingWorkflowId ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  "Delete Workflow"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
