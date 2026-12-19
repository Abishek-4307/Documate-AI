import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Bot,
  CheckCircle2,
  Database,
  FileText,
  KeyRound,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import {
  askChatQuestion,
  createChatSession,
  deleteChatSession,
  getAiChatStatus,
  getChatSessionDetail,
  getDocumentIndexStatus,
  indexDocumentForChat,
  listChatSessions,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const SAMPLE_PROMPTS = [
  "Summarize the main purpose and key takeaways of this PDF.",
  "What important dates, numbers, or obligations are stated in this document?",
  "List the core sections or recommendations covered here.",
];

const INDEX_BADGES = {
  ready: {
    label: "Indexed & Ready",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  not_indexed: {
    label: "Not Indexed Yet",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
  },
  processing: {
    label: "Indexing...",
    cls: "bg-blue-50 text-blue-700 border-blue-200",
  },
  failed: {
    label: "Indexing Failed",
    cls: "bg-rose-50 text-rose-700 border-rose-200",
  },
};

function formatMessageTime(isoValue) {
  if (!isoValue) return "";
  try {
    return new Date(isoValue).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatSessionDate(isoValue) {
  if (!isoValue) return "";
  try {
    return new Date(isoValue).toLocaleDateString([], {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export default function AiPdfChatPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [indexStatus, setIndexStatus] = useState(null);
  const [isLoadingIndexStatus, setIsLoadingIndexStatus] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);

  const [sessions, setSessions] = useState([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [activeSession, setActiveSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoadingSessionDetail, setIsLoadingSessionDetail] = useState(false);

  const [question, setQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState("");
  const [error, setError] = useState("");
  const [activeCitation, setActiveCitation] = useState(null);

  const messagesEndRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    async function loadAiStatus() {
      try {
        const statusData = await getAiChatStatus();
        if (!cancelled) {
          setAiStatus(statusData);
        }
      } catch {
        // Defer handling to user action if status check is unavailable
      }
    }
    loadAiStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (messagesEndRef.current && typeof messagesEndRef.current.scrollIntoView === "function") {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, isSending]);

  const loadSessionMessages = useCallback(
    async (sessionId, { updateUrl = true } = {}) => {
      if (!sessionId) {
        setActiveSession(null);
        setMessages([]);
        return;
      }
      setIsLoadingSessionDetail(true);
      setError("");
      try {
        const detail = await getChatSessionDetail(sessionId);
        setActiveSession(detail.session);
        setMessages(detail.messages || []);
        if (updateUrl) {
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.set("sessionId", sessionId);
              return next;
            },
            { replace: true }
          );
        }
      } catch (err) {
        setError(err?.message || "Unable to load chat history for this conversation.");
      } finally {
        setIsLoadingSessionDetail(false);
      }
    },
    [setSearchParams]
  );

  const refreshDocumentWorkspace = useCallback(
    async (doc) => {
      if (!doc) return;
      setIsLoadingIndexStatus(true);
      setIsLoadingSessions(true);
      setError("");
      try {
        const [idxData, sessData] = await Promise.all([
          getDocumentIndexStatus(doc.id),
          listChatSessions(doc.id),
        ]);
        setIndexStatus(idxData);
        const docSessions = sessData?.sessions || [];
        setSessions(docSessions);

        const urlSessionId = searchParams.get("sessionId");
        const matchingUrlSession = urlSessionId
          ? docSessions.find((s) => s.id === urlSessionId)
          : null;
        const targetSession = matchingUrlSession || docSessions[0] || null;
        if (targetSession) {
          await loadSessionMessages(targetSession.id, { updateUrl: true });
        } else {
          setActiveSession(null);
          setMessages([]);
        }
      } catch (err) {
        setError(err?.message || "Unable to load AI chat workspace state for this PDF.");
      } finally {
        setIsLoadingIndexStatus(false);
        setIsLoadingSessions(false);
      }
    },
    [loadSessionMessages, searchParams]
  );

  // Restore session directly from ?sessionId=... on page refresh when no document is pre-selected
  useEffect(() => {
    const urlSessionId = searchParams.get("sessionId");
    if (!urlSessionId || selectedDoc) return;

    let cancelled = false;
    async function restoreFromUrlSession() {
      setIsLoadingSessionDetail(true);
      try {
        const detail = await getChatSessionDetail(urlSessionId);
        if (cancelled) return;
        const sess = detail.session;
        setActiveSession(sess);
        setMessages(detail.messages || []);
        const [idxData, listData] = await Promise.all([
          getDocumentIndexStatus(sess.document_id),
          listChatSessions(sess.document_id),
        ]);
        if (cancelled) return;
        setIndexStatus(idxData);
        setSessions(listData?.sessions || []);
        setSelectedDoc({
          id: sess.document_id,
          original_filename: sess.document_filename,
        });
      } catch {
        // Ignore stale session URL param cleanly
      } finally {
        if (!cancelled) {
          setIsLoadingSessionDetail(false);
        }
      }
    }
    restoreFromUrlSession();
    return () => {
      cancelled = true;
    };
  }, [searchParams, selectedDoc]);

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setActiveSession(null);
    setMessages([]);
    setIndexStatus(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("sessionId");
        return next;
      },
      { replace: true }
    );
    refreshDocumentWorkspace(doc);
  }

  async function handleIndexDocument({ forceReindex = false } = {}) {
    if (!selectedDoc || isIndexing) return;
    setIsIndexing(true);
    setError("");
    try {
      const updated = await indexDocumentForChat(selectedDoc.id, { forceReindex });
      setIndexStatus(updated);
    } catch (err) {
      setError(err?.message || "Unable to index this PDF for AI chat.");
      try {
        const refreshed = await getDocumentIndexStatus(selectedDoc.id);
        setIndexStatus(refreshed);
      } catch {
        // ignore secondary status fetch failure
      }
    } finally {
      setIsIndexing(false);
    }
  }

  async function handleCreateNewSession() {
    if (!selectedDoc || isSending) return;
    setError("");
    try {
      const created = await createChatSession({ document_id: selectedDoc.id });
      setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setActiveSession(created);
      setMessages([]);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("sessionId", created.id);
          return next;
        },
        { replace: true }
      );
      return created;
    } catch (err) {
      setError(err?.message || "Unable to start a new chat conversation.");
      return null;
    }
  }

  async function handleDeleteSession(sessionId, event) {
    event?.stopPropagation();
    if (!sessionId || deletingSessionId) return;
    setDeletingSessionId(sessionId);
    setError("");
    try {
      await deleteChatSession(sessionId);
      const remaining = sessions.filter((s) => s.id !== sessionId);
      setSessions(remaining);

      if (activeSession?.id === sessionId) {
        if (remaining.length > 0) {
          await loadSessionMessages(remaining[0].id, { updateUrl: true });
        } else {
          setActiveSession(null);
          setMessages([]);
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.delete("sessionId");
              return next;
            },
            { replace: true }
          );
        }
      }
    } catch (err) {
      setError(err?.message || "Unable to delete this chat conversation.");
    } finally {
      setDeletingSessionId("");
    }
  }

  async function submitQuestion(rawText) {
    const trimmed = rawText.trim();
    if (!trimmed || !selectedDoc || isSending) return;

    setIsSending(true);
    setError("");
    try {
      let targetSession = activeSession;
      if (!targetSession) {
        targetSession = await createChatSession({ document_id: selectedDoc.id });
        setSessions((prev) => [targetSession, ...prev]);
        setActiveSession(targetSession);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("sessionId", targetSession.id);
            return next;
          },
          { replace: true }
        );
      }

      const response = await askChatQuestion(targetSession.id, {
        question: trimmed,
        top_k: 5,
      });

      setQuestion("");
      setActiveSession(response.session);
      setSessions((prev) => [
        response.session,
        ...prev.filter((item) => item.id !== response.session.id),
      ]);
      setMessages((prev) => [
        ...prev,
        response.user_message,
        response.assistant_message,
      ]);

      // Refresh index status if auto-indexing happened during the first question
      if (!indexStatus || indexStatus.status !== "ready") {
        try {
          const freshIdx = await getDocumentIndexStatus(selectedDoc.id);
          setIndexStatus(freshIdx);
        } catch {
          // non-fatal status refresh
        }
      }
    } catch (err) {
      setError(err?.message || "Failed to generate an AI answer for your question.");
    } finally {
      setIsSending(false);
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    submitQuestion(question);
  }

  function handleTextareaKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitQuestion(question);
    }
  }

  const indexBadge =
    INDEX_BADGES[indexStatus?.status || "not_indexed"] || INDEX_BADGES.not_indexed;
  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Chat with PDF"
        description="Ask natural-language questions about your uploaded PDFs—including scanned documents via OCR—and inspect grounded answers with clickable page citations."
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {isByokBlocked && (
          <div
            role="status"
            className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">
                  {!aiStatus.encryption_configured
                    ? "Server encryption key is not configured yet."
                    : "Your OpenAI API key is required to use AI PDF Chat."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must set AI_ENCRYPTION_KEY on the backend before user API keys can be stored or used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your personal OpenAI API key in AI Configuration to enable indexing (${aiStatus.embedding_model}) and chat (${aiStatus.llm_model}).`}
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm" className="shrink-0">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Configure OpenAI API Key</span>
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Sidebar: Document Picker, Index Status, and Conversations */}
          <aside className="space-y-6 lg:col-span-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">1. Select PDF Document</h2>
                <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
                  Private Library
                </span>
              </div>

              <DocumentSelector
                multiple={false}
                selectedIds={selectedDoc ? [selectedDoc.id] : []}
                onSelectSingle={handleSelectDocument}
              />
            </section>

            {selectedDoc && (
              <>
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                        Selected Document
                      </p>
                      <h3
                        className="mt-1 truncate text-sm font-bold text-slate-900"
                        title={selectedDoc.original_filename}
                      >
                        {selectedDoc.original_filename}
                      </h3>
                      {(selectedDoc.page_count || selectedDoc.file_size) && (
                        <p className="mt-1 text-xs text-slate-500">
                          {selectedDoc.page_count ? `${selectedDoc.page_count} pages` : ""}
                          {selectedDoc.page_count && selectedDoc.file_size ? " · " : ""}
                          {selectedDoc.file_size ? formatFileSize(selectedDoc.file_size) : ""}
                        </p>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${indexBadge.cls}`}
                    >
                      {isIndexing ? "Indexing..." : indexBadge.label}
                    </span>
                  </div>

                  {isLoadingIndexStatus ? (
                    <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Checking vector index...</span>
                    </div>
                  ) : (
                    indexStatus && (
                      <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-medium text-slate-700">
                            <Database className="h-3.5 w-3.5 text-violet-600" />
                            <span>Indexed Chunks</span>
                          </span>
                          <span className="font-semibold text-slate-900">
                            {indexStatus.chunk_count ?? 0}
                          </span>
                        </div>
                        {indexStatus.status === "ready" && (
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>
                              Digital pages: {indexStatus.digital_pages_count} · OCR pages:{" "}
                              {indexStatus.ocr_pages_count}
                            </span>
                          </div>
                        )}
                        {indexStatus.error_message && (
                          <p className="text-rose-700">{indexStatus.error_message}</p>
                        )}
                      </div>
                    )
                  )}

                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isByokBlocked || isIndexing || isSending}
                      onClick={() =>
                        handleIndexDocument({
                          forceReindex: indexStatus?.status === "ready",
                        })
                      }
                    >
                      {isIndexing ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Indexing PDF...</span>
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>
                            {indexStatus?.status === "ready" ? "Re-index PDF" : "Index PDF"}
                          </span>
                        </>
                      )}
                    </Button>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">
                      Conversations
                    </h2>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isByokBlocked || isSending}
                      onClick={handleCreateNewSession}
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      <span>New Chat</span>
                    </Button>
                  </div>

                  {isLoadingSessions ? (
                    <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Loading conversations...</span>
                    </div>
                  ) : sessions.length === 0 ? (
                    <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-500">
                      No conversations yet for this PDF. Ask your first question on the right or
                      click <strong>New Chat</strong>.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2" aria-label="Document chat sessions">
                      {sessions.map((sess) => {
                        const isActive = activeSession?.id === sess.id;
                        return (
                          <li key={sess.id}>
                            <div
                              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
                                isActive
                                  ? "border-violet-300 bg-violet-50/80"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => loadSessionMessages(sess.id, { updateUrl: true })}
                                className="min-w-0 flex-1 text-left"
                              >
                                <p className="truncate text-xs font-semibold text-slate-900">
                                  {sess.title}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  {sess.message_count} messages ·{" "}
                                  {formatSessionDate(sess.updated_at)}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteSession(sess.id, e)}
                                disabled={deletingSessionId === sess.id}
                                aria-label={`Delete conversation ${sess.title}`}
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                              >
                                {deletingSessionId === sess.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}
          </aside>

          {/* Right Main Chat Workspace */}
          <section className="flex min-h-[600px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/60 px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                  <MessageSquareText className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-bold text-slate-900">
                    {selectedDoc
                      ? activeSession?.title || selectedDoc.original_filename
                      : "AI Document Assistant"}
                  </h2>
                  <p className="truncate text-xs text-slate-500">
                    {selectedDoc
                      ? `Grounded answers for ${selectedDoc.original_filename}`
                      : "Select an uploaded PDF on the left to start chatting"}
                  </p>
                </div>
              </div>

              {selectedDoc && (
                <div className="flex items-center gap-2">
                  {activeSession && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isByokBlocked || isSending}
                      onClick={handleCreateNewSession}
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      <span>New Conversation</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {error.toLowerCase().includes("api key") && (
                  <Button to="/settings/ai" variant="outline" size="sm">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open AI Settings</span>
                  </Button>
                )}
              </div>
            )}

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-6">
              {!selectedDoc ? (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                    <Sparkles className="h-7 w-7" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-bold text-slate-900">
                    Choose a PDF to Begin
                  </h3>
                  <p className="mt-2 max-w-md text-sm text-slate-600">
                    Select any uploaded PDF from your private library (or upload a new one) to
                    extract text, build semantic embeddings, and ask cited questions.
                  </p>
                </div>
              ) : isLoadingSessionDetail ? (
                <div className="flex h-full items-center justify-center py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-violet-600" />
                  <span>Loading conversation history...</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                    <FileText className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-base font-bold text-slate-900">
                    Ask anything about {selectedDoc.original_filename}
                  </h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                    Every answer is strictly grounded in your document text—using embedded PDF
                    text cleanly and falling back to OCR automatically for scanned pages.
                  </p>
                  <div className="mt-6 flex max-w-xl flex-wrap justify-center gap-2">
                    {SAMPLE_PROMPTS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        disabled={isByokBlocked || isSending}
                        onClick={() => submitQuestion(sample)}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:border-violet-300 hover:bg-violet-50/70 hover:text-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === "user";
                  return (
                    <div
                      key={msg.id}
                      className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      {!isUser && (
                        <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                          <Bot className="h-4 w-4" aria-hidden="true" />
                        </span>
                      )}

                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                          isUser
                            ? "bg-blue-600 text-white"
                            : "border border-slate-200 bg-slate-50/80 text-slate-800"
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-4 text-[11px] opacity-80">
                          <span className="font-semibold">
                            {isUser ? "You" : "DocuMate AI"}
                          </span>
                          <span>{formatMessageTime(msg.created_at)}</span>
                        </div>

                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>

                        {!isUser && msg.insufficient_evidence && (
                          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-100/80 px-2.5 py-1 text-xs font-medium text-amber-900">
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Insufficient evidence found in this document</span>
                          </div>
                        )}

                        {!isUser && msg.citations && msg.citations.length > 0 && (
                          <div className="mt-3 border-t border-slate-200/80 pt-2.5">
                            <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-500 uppercase">
                              <CheckCircle2
                                className="h-3.5 w-3.5 text-emerald-600"
                                aria-hidden="true"
                              />
                              <span>Source Citations</span>
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {msg.citations.map((cit) => (
                                <button
                                  key={`${msg.id}-p${cit.page_number}-c${cit.chunk_index}`}
                                  type="button"
                                  onClick={() => setActiveCitation(cit)}
                                  title={cit.excerpt}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-white px-2.5 py-1 text-xs font-semibold text-violet-700 transition-colors hover:border-violet-400 hover:bg-violet-50"
                                >
                                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                                  <span>Page {cit.page_number}</span>
                                  <span className="text-[10px] font-normal text-slate-500">
                                    ({Math.round((cit.score || 0) * 100)}%)
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {isUser && (
                        <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                          <UserIcon className="h-4 w-4" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                  );
                })
              )}

              {isSending && (
                <div className="flex items-start gap-3">
                  <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                    <Bot className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                    <span>Searching document and generating grounded answer...</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Question Composer */}
            <form
              onSubmit={handleFormSubmit}
              className="border-t border-slate-200 bg-white p-4"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label htmlFor="ai-chat-question-input" className="sr-only">
                    Ask a question about this PDF
                  </label>
                  <textarea
                    id="ai-chat-question-input"
                    rows={2}
                    maxLength={2000}
                    disabled={!selectedDoc || isByokBlocked || isSending}
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    onKeyDown={handleTextareaKeyDown}
                    placeholder={
                      isByokBlocked
                        ? "Configure your OpenAI API key in AI Settings first..."
                        : selectedDoc
                          ? `Ask a question about ${selectedDoc.original_filename}...`
                          : "Select a PDF document first to ask questions..."
                    }
                    className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:ring-2 focus:ring-violet-600/20 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={!selectedDoc || isByokBlocked || isSending || !question.trim()}
                >
                  {isSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Send</span>
                </Button>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>Press Enter to send · Shift+Enter for new line</span>
                <span>{question.length}/2000</span>
              </div>
            </form>
          </section>
        </div>
      </div>

      <CitedPagePreviewModal
        citation={activeCitation}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
}
