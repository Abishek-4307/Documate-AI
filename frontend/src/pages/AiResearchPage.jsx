import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  BrainCircuit,
  FolderPlus,
  KeyRound,
  MessageSquareText,
  ScrollText,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import PageHeader from "../components/PageHeader";
import ResearchChatPanel from "../components/ResearchChatPanel";
import ResearchDocumentPicker from "../components/ResearchDocumentPicker";
import ResearchReportPanel from "../components/ResearchReportPanel";
import ResearchSessionList from "../components/ResearchSessionList";
import {
  askResearchQuestion,
  attachResearchDocuments,
  createResearchSession,
  deleteResearchSession,
  detachResearchDocument,
  generateResearchReport,
  getAiChatStatus,
  getResearchSession,
  listResearchMessages,
  listResearchReports,
  listResearchSessions,
  updateResearchSession,
} from "../services/api";

export default function AiResearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") === "reports" ? "reports" : "chat";
  const urlSessionId = searchParams.get("sessionId") || "";

  const [activeTab, setActiveTab] = useState(initialTab);
  const [aiStatus, setAiStatus] = useState(null);

  // Session list state
  const [sessions, setSessions] = useState([]);
  const [sessionsTotal, setSessionsTotal] = useState(0);
  const [sessionsPage, setSessionsPage] = useState(1);
  const [sessionsTotalPages, setSessionsTotalPages] = useState(0);
  const [statusFilter, setStatusFilter] = useState("all");
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState("");

  // Active session detail state
  const [activeSessionId, setActiveSessionId] = useState(urlSessionId);
  const [sessionDetail, setSessionDetail] = useState(null);
  const [isLoadingSessionDetail, setIsLoadingSessionDetail] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");

  // Research Q&A messages state
  const [messages, setMessages] = useState([]);
  const [messagesTotal, setMessagesTotal] = useState(0);
  const [messagesPage, setMessagesPage] = useState(1);
  const [messagesTotalPages, setMessagesTotalPages] = useState(0);
  const [messageWarnings, setMessageWarnings] = useState([]);
  const [isLoadingMoreMessages, setIsLoadingMoreMessages] = useState(false);
  const [reasoningMode, setReasoningMode] = useState("standard");
  const [topK, setTopK] = useState(10);
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [chatError, setChatError] = useState("");

  // Report history state (strictly separate from chat messages)
  const [reports, setReports] = useState([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [reportsPage, setReportsPage] = useState(1);
  const [reportsTotalPages, setReportsTotalPages] = useState(0);
  const [reportsWarnings, setReportsWarnings] = useState([]);
  const [isLoadingReports, setIsLoadingReports] = useState(false);
  const [reportsError, setReportsError] = useState("");

  // Modals & mutations
  const [pickerMode, setPickerMode] = useState(""); // "" | "create" | "attach"
  const [isSubmittingPicker, setIsSubmittingPicker] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [deletingSessionId, setDeletingSessionId] = useState("");
  const [updatingSessionId, setUpdatingSessionId] = useState("");
  const [detachingDocId, setDetachingDocId] = useState("");
  const [activeCitation, setActiveCitation] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      try {
        const res = await getAiChatStatus();
        if (!cancelled) setAiStatus(res);
      } catch {
        // Non-blocking; individual endpoints enforce exact configuration status
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const syncUrlParams = useCallback(
    (nextSessionId, nextTab = activeTab) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (nextSessionId) {
            params.set("sessionId", nextSessionId);
          } else {
            params.delete("sessionId");
          }
          if (nextTab === "reports") {
            params.set("tab", "reports");
          } else {
            params.delete("tab");
          }
          return params;
        },
        { replace: true }
      );
    },
    [activeTab, setSearchParams]
  );

  const loadSessions = useCallback(
    async ({ page = sessionsPage, filter = statusFilter } = {}) => {
      setIsLoadingSessions(true);
      setSessionsError("");
      try {
        const res = await listResearchSessions({
          page,
          pageSize: 15,
          status: filter === "all" ? undefined : filter,
        });
        setSessions(res.items || []);
        setSessionsTotal(res.total || 0);
        setSessionsPage(res.page || 1);
        setSessionsTotalPages(res.total_pages || 0);
        return res.items || [];
      } catch (err) {
        setSessionsError(
          err?.message || "Unable to load your multi-document research sessions."
        );
        return [];
      } finally {
        setIsLoadingSessions(false);
      }
    },
    [sessionsPage, statusFilter]
  );

  const loadMessagesPage = useCallback(async (sessionId, page = 1) => {
    if (!sessionId) return;
    setIsLoadingMoreMessages(true);
    try {
      const res = await listResearchMessages(sessionId, {
        page,
        pageSize: 20,
        sortOrder: "asc",
      });
      setMessages(res.items || []);
      setMessagesTotal(res.total || 0);
      setMessagesPage(res.page || 1);
      setMessagesTotalPages(res.total_pages || 0);
      setMessageWarnings(res.availability_warnings || []);
    } catch (err) {
      setChatError(err?.message || "Unable to load conversation messages.");
    } finally {
      setIsLoadingMoreMessages(false);
    }
  }, []);

  const loadReportsPage = useCallback(async (sessionId, page = 1) => {
    if (!sessionId) return;
    setIsLoadingReports(true);
    setReportsError("");
    try {
      const res = await listResearchReports(sessionId, {
        page,
        pageSize: 20,
      });
      setReports(res.items || []);
      setReportsTotal(res.total || 0);
      setReportsPage(res.page || 1);
      setReportsTotalPages(res.total_pages || 0);
      setReportsWarnings(res.availability_warnings || []);
    } catch (err) {
      setReportsError(
        err?.message || "Unable to load generated report history."
      );
    } finally {
      setIsLoadingReports(false);
    }
  }, []);

  const openSession = useCallback(
    async (sessionId) => {
      if (!sessionId) {
        setActiveSessionId("");
        setSessionDetail(null);
        setMessages([]);
        setReports([]);
        syncUrlParams("");
        return;
      }

      setActiveSessionId(sessionId);
      setIsLoadingSessionDetail(true);
      setWorkspaceError("");
      setChatError("");
      setReportsError("");
      syncUrlParams(sessionId);

      try {
        const detail = await getResearchSession(sessionId);
        setSessionDetail(detail);
        await Promise.all([
          loadMessagesPage(sessionId, 1),
          loadReportsPage(sessionId, 1),
        ]);
      } catch (err) {
        if (err?.status === 404) {
          setActiveSessionId("");
          setSessionDetail(null);
          syncUrlParams("");
        }
        setWorkspaceError(
          err?.message || "Unable to open this research session."
        );
      } finally {
        setIsLoadingSessionDetail(false);
      }
    },
    [loadMessagesPage, loadReportsPage, syncUrlParams]
  );

  // Initial load on mount
  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      const list = await loadSessions({ page: 1, filter: "all" });
      if (!mounted) return;
      if (urlSessionId) {
        await openSession(urlSessionId);
      } else if (list.length > 0) {
        await openSession(list[0].id);
      }
    }
    bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFilterChange(nextFilter) {
    setStatusFilter(nextFilter);
    setSessionsPage(1);
    await loadSessions({ page: 1, filter: nextFilter });
  }

  async function handleSessionsPageChange(nextPage) {
    setSessionsPage(nextPage);
    await loadSessions({ page: nextPage, filter: statusFilter });
  }

  async function handlePickerConfirm({ title, documentIds }) {
    setIsSubmittingPicker(true);
    setPickerError("");
    try {
      if (pickerMode === "create") {
        const createdDetail = await createResearchSession({
          title,
          document_ids: documentIds,
        });
        setPickerMode("");
        await loadSessions({ page: 1, filter: statusFilter });
        const createdId = createdDetail.session.id;
        setActiveSessionId(createdId);
        setSessionDetail(createdDetail);
        setMessages([]);
        setMessagesTotal(0);
        setMessagesPage(1);
        setMessagesTotalPages(0);
        setMessageWarnings([]);
        setReports([]);
        setReportsTotal(0);
        setReportsPage(1);
        setReportsTotalPages(0);
        setReportsWarnings([]);
        syncUrlParams(createdId);
      } else if (pickerMode === "attach" && activeSessionId) {
        const updatedDetail = await attachResearchDocuments(
          activeSessionId,
          documentIds
        );
        setSessionDetail(updatedDetail);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === updatedDetail.session.id ? updatedDetail.session : s
          )
        );
        setPickerMode("");
      }
    } catch (err) {
      setPickerError(
        err?.message || "Unable to save selected documents to the session."
      );
    } finally {
      setIsSubmittingPicker(false);
    }
  }

  async function handleDetachDocument(documentId) {
    if (!activeSessionId || detachingDocId) return;
    setDetachingDocId(documentId);
    setWorkspaceError("");
    try {
      const updated = await detachResearchDocument(activeSessionId, documentId);
      setSessionDetail(updated);
      setSessions((prev) =>
        prev.map((s) => (s.id === updated.session.id ? updated.session : s))
      );
    } catch (err) {
      setWorkspaceError(
        err?.message || "Unable to detach this document from the session."
      );
    } finally {
      setDetachingDocId("");
    }
  }

  async function handleRenameSession(sessionId, newTitle) {
    setUpdatingSessionId(sessionId);
    setWorkspaceError("");
    try {
      const updated = await updateResearchSession(sessionId, {
        title: newTitle,
      });
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? updated : s))
      );
      if (sessionDetail?.session?.id === sessionId) {
        setSessionDetail((prev) => (prev ? { ...prev, session: updated } : prev));
      }
      return true;
    } catch (err) {
      setWorkspaceError(err?.message || "Unable to rename research session.");
      return false;
    } finally {
      setUpdatingSessionId("");
    }
  }

  async function handleToggleArchiveSession(session) {
    setUpdatingSessionId(session.id);
    setWorkspaceError("");
    const nextStatus = session.status === "archived" ? "active" : "archived";
    try {
      const updated = await updateResearchSession(session.id, {
        status: nextStatus,
      });
      setSessions((prev) =>
        prev.map((s) => (s.id === session.id ? updated : s))
      );
      if (sessionDetail?.session?.id === session.id) {
        setSessionDetail((prev) => (prev ? { ...prev, session: updated } : prev));
      }
    } catch (err) {
      setWorkspaceError(err?.message || "Unable to update session status.");
    } finally {
      setUpdatingSessionId("");
    }
  }

  async function handleDeleteSession(sessionId) {
    setDeletingSessionId(sessionId);
    setWorkspaceError("");
    try {
      await deleteResearchSession(sessionId);
      const remaining = sessions.filter((s) => s.id !== sessionId);
      setSessions(remaining);
      setSessionsTotal((prev) => Math.max(0, prev - 1));
      if (activeSessionId === sessionId) {
        if (remaining.length > 0) {
          await openSession(remaining[0].id);
        } else {
          await openSession("");
        }
      }
      return true;
    } catch (err) {
      setWorkspaceError(err?.message || "Unable to delete research session.");
      return false;
    } finally {
      setDeletingSessionId("");
    }
  }

  async function handleSendMessage(questionText) {
    if (!activeSessionId || isSendingMessage) return false;
    setIsSendingMessage(true);
    setChatError("");
    try {
      const res = await askResearchQuestion(activeSessionId, {
        question: questionText,
        top_k: topK,
        ocr_language: "eng",
        reasoning_mode: reasoningMode,
      });

      if (res.session) {
        setSessionDetail(res.session);
        setSessions((prev) => [
          res.session.session,
          ...prev.filter((s) => s.id !== res.session.session.id),
        ]);
      }

      setMessages((prev) => [
        ...prev,
        res.user_message,
        res.assistant_message,
      ]);
      setMessagesTotal((prev) => prev + 2);
      if (Array.isArray(res.warnings) && res.warnings.length > 0) {
        setMessageWarnings(res.warnings);
      }
      return true;
    } catch (err) {
      setChatError(
        err?.message ||
          "Unable to process this research query. Please adjust your question or try again."
      );
      return false;
    } finally {
      setIsSendingMessage(false);
    }
  }

  async function handleGenerateReport(payload) {
    if (!activeSessionId) return null;
    const created = await generateResearchReport(activeSessionId, payload);
    await loadReportsPage(activeSessionId, 1);
    return created;
  }

  function handleTabSwitch(tabId) {
    setActiveTab(tabId);
    syncUrlParams(activeSessionId, tabId);
  }

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);
  const currentSession = sessionDetail?.session || null;

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="Phase 14 Multi-Document AI"
        title="Multi-Document Research & PDF Report Generator"
        description="Analyze 2–10 PDFs in persistent research workspaces, run Standard or Deep multi-step reasoning with verified page citations, and synthesize downloadable searchable PDF reports."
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
                  Add your encrypted BYOK OpenAI key in AI Settings to run multi-document Q&A, deep reasoning, and PDF report synthesis.
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Configure AI Key</span>
            </Button>
          </div>
        )}

        {workspaceError && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{workspaceError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Session Dashboard */}
          <div className="lg:col-span-4 xl:col-span-3">
            <ResearchSessionList
              sessions={sessions}
              total={sessionsTotal}
              page={sessionsPage}
              totalPages={sessionsTotalPages}
              statusFilter={statusFilter}
              activeSessionId={activeSessionId}
              isLoading={isLoadingSessions}
              error={sessionsError}
              deletingSessionId={deletingSessionId}
              updatingSessionId={updatingSessionId}
              onFilterChange={handleFilterChange}
              onPageChange={handleSessionsPageChange}
              onRefresh={() => loadSessions()}
              onOpenNewSession={() => {
                setPickerError("");
                setPickerMode("create");
              }}
              onSelectSession={openSession}
              onRenameSession={handleRenameSession}
              onToggleArchiveSession={handleToggleArchiveSession}
              onDeleteSession={handleDeleteSession}
            />
          </div>

          {/* Right Column: Active Workspace */}
          <div className="lg:col-span-8 xl:col-span-9">
            {!activeSessionId && !isLoadingSessionDetail ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-xs">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <BrainCircuit className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-lg font-bold text-slate-900">
                  Start a Multi-Document Research Session
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
                  Select 2 to 10 PDF documents to compare findings, run deep multi-step reasoning, verify citations with page previews, and generate formatted PDF reports.
                </p>
                <div className="mt-6">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => {
                      setPickerError("");
                      setPickerMode("create");
                    }}
                  >
                    <FolderPlus className="h-4 w-4" aria-hidden="true" />
                    <span>New Research Session</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Active Session Header & Mode Tabs */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <BookOpen
                          className="h-4 w-4 shrink-0 text-violet-600"
                          aria-hidden="true"
                        />
                        <h2 className="truncate text-lg font-bold text-slate-900">
                          {currentSession?.title || "Loading Workspace..."}
                        </h2>
                      </div>
                      {currentSession && (
                        <p className="mt-1 text-xs text-slate-500">
                          {currentSession.document_count} attached PDF(s) •{" "}
                          {currentSession.ready_document_count} indexed •{" "}
                          {messagesTotal} research message(s) •{" "}
                          {reportsTotal} generated report(s)
                        </p>
                      )}
                    </div>

                    <div
                      role="tablist"
                      aria-label="Research Workspace Views"
                      className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "chat"}
                        onClick={() => handleTabSwitch("chat")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                          activeTab === "chat"
                            ? "bg-white text-blue-700 shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <MessageSquareText
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        <span>Research Chat</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "reports"}
                        onClick={() => handleTabSwitch("reports")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                          activeTab === "reports"
                            ? "bg-white text-violet-700 shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <ScrollText
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        <span>PDF Reports ({reportsTotal})</span>
                      </button>
                    </div>
                  </div>
                </div>

                {activeTab === "chat" ? (
                  <ResearchChatPanel
                    sessionDetail={sessionDetail}
                    messages={messages}
                    messagesTotal={messagesTotal}
                    messagesPage={messagesPage}
                    messagesTotalPages={messagesTotalPages}
                    availabilityWarnings={messageWarnings}
                    isLoadingSession={isLoadingSessionDetail}
                    isLoadingMoreMessages={isLoadingMoreMessages}
                    isSending={isSendingMessage}
                    reasoningMode={reasoningMode}
                    topK={topK}
                    isByokBlocked={isByokBlocked}
                    detachingDocId={detachingDocId}
                    error={chatError}
                    onReasoningModeChange={setReasoningMode}
                    onTopKChange={setTopK}
                    onOpenAttachDocs={() => {
                      setPickerError("");
                      setPickerMode("attach");
                    }}
                    onDetachDoc={handleDetachDocument}
                    onLoadMessagePage={(p) =>
                      loadMessagesPage(activeSessionId, p)
                    }
                    onSendMessage={handleSendMessage}
                    onSelectCitation={setActiveCitation}
                  />
                ) : (
                  <ResearchReportPanel
                    sessionDetail={sessionDetail}
                    reports={reports}
                    reportsTotal={reportsTotal}
                    reportsPage={reportsPage}
                    reportsTotalPages={reportsTotalPages}
                    reportsWarnings={reportsWarnings}
                    isLoadingReports={isLoadingReports}
                    reportsError={reportsError}
                    isByokBlocked={isByokBlocked}
                    onGenerateReport={handleGenerateReport}
                    onRefreshReports={() =>
                      loadReportsPage(activeSessionId, 1)
                    }
                    onLoadReportsPage={(p) =>
                      loadReportsPage(activeSessionId, p)
                    }
                    onSelectCitation={setActiveCitation}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {pickerMode && (
        <ResearchDocumentPicker
          mode={pickerMode}
          existingDocumentIds={(sessionDetail?.documents || []).map(
            (d) => d.document_id
          )}
          isSubmitting={isSubmittingPicker}
          submitError={pickerError}
          onCancel={() => {
            if (!isSubmittingPicker) {
              setPickerMode("");
              setPickerError("");
            }
          }}
          onConfirm={handlePickerConfirm}
        />
      )}

      <CitedPagePreviewModal
        citation={activeCitation}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
}
