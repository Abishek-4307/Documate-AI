import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Layers,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import Button from "./Button";
import SafeFormattedText from "./SafeFormattedText";

const INDEX_BADGES = {
  ready: {
    label: "Indexed",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  not_indexed: {
    label: "Will auto-index",
    cls: "border-amber-200 bg-amber-50 text-amber-800",
  },
  processing: {
    label: "Indexing...",
    cls: "border-blue-200 bg-blue-50 text-blue-700",
  },
  failed: {
    label: "Index failed",
    cls: "border-rose-200 bg-rose-50 text-rose-700",
  },
};

const COVERAGE_BADGES = {
  sufficient: "border-emerald-200 bg-emerald-50 text-emerald-800",
  partial: "border-amber-200 bg-amber-50 text-amber-800",
  insufficient: "border-rose-200 bg-rose-50 text-rose-800",
};

const SAMPLE_QUESTIONS = [
  "Compare the main conclusions, numbers, and key differences across these PDFs.",
  "What shared risks, timelines, or obligations appear across the attached documents?",
  "Identify any conflicting claims or missing evidence between these documents.",
];

function formatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function ResearchChatPanel({
  sessionDetail,
  messages = [],
  messagesTotal = 0,
  messagesPage = 1,
  messagesTotalPages = 0,
  availabilityWarnings = [],
  isLoadingSession = false,
  isLoadingMoreMessages = false,
  isSending = false,
  reasoningMode = "standard",
  topK = 10,
  isByokBlocked = false,
  detachingDocId = "",
  error = "",
  onReasoningModeChange,
  onTopKChange,
  onOpenAttachDocs,
  onDetachDoc,
  onLoadMessagePage,
  onSendMessage,
  onSelectCitation,
}) {
  const [question, setQuestion] = useState("");
  const [expandedDeepMetaIds, setExpandedDeepMetaIds] = useState({});
  const [showDocsDrawer, setShowDocsDrawer] = useState(true);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (
      messagesEndRef.current &&
      typeof messagesEndRef.current.scrollIntoView === "function"
    ) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, isSending]);

  async function submitQuestion(raw) {
    const trimmed = raw.trim();
    if (!trimmed || isSending || isByokBlocked) return;
    const ok = await onSendMessage?.(trimmed);
    if (ok) {
      setQuestion("");
    }
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    submitQuestion(question);
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitQuestion(question);
    }
  }

  function toggleDeepMeta(msgId) {
    setExpandedDeepMetaIds((prev) => ({
      ...prev,
      [msgId]: !prev[msgId],
    }));
  }

  const attachedDocs = sessionDetail?.documents || [];
  const sessionWarnings = sessionDetail?.warnings || [];

  return (
    <div className="space-y-4">
      {/* Attached Session Documents Bar */}
      <section
        aria-label="Session Documents"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowDocsDrawer((prev) => !prev)}
            className="flex items-center gap-2 text-left"
          >
            <Layers className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span className="text-sm font-bold text-slate-900">
              Attached Session PDFs ({attachedDocs.length} / 10)
            </span>
            {showDocsDrawer ? (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
          </button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenAttachDocs}
            disabled={attachedDocs.length >= 10 || isSending}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {attachedDocs.length >= 10 ? "Max 10 PDFs Reached" : "Attach PDFs"}
            </span>
          </Button>
        </div>

        {showDocsDrawer && (
          <div className="mt-3 flex flex-wrap gap-2">
            {attachedDocs.map((doc) => {
              const badge =
                INDEX_BADGES[doc.index_status] || INDEX_BADGES.not_indexed;
              const isDetaching = detachingDocId === doc.document_id;
              return (
                <div
                  key={doc.document_id}
                  className="inline-flex max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs"
                >
                  <FileText
                    className="h-3.5 w-3.5 shrink-0 text-blue-600"
                    aria-hidden="true"
                  />
                  <span
                    className="max-w-[180px] truncate font-semibold text-slate-800"
                    title={doc.original_filename}
                  >
                    {doc.original_filename}
                  </span>
                  <span className="text-slate-500">({doc.page_count}p)</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  {attachedDocs.length > 1 && (
                    <button
                      type="button"
                      disabled={isDetaching || isSending}
                      onClick={() => onDetachDoc?.(doc.document_id)}
                      aria-label={`Detach ${doc.original_filename}`}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                    >
                      {isDetaching ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {(sessionWarnings.length > 0 || availabilityWarnings.length > 0) && (
          <div className="mt-3 space-y-1.5">
            {[...sessionWarnings, ...availabilityWarnings].map((w, idx) => (
              <div
                key={`warn-${idx}`}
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
      </section>

      {/* Main Conversation Card */}
      <section className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xs">
        {/* Reasoning Mode & Retrieval Controls Bar */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Reasoning Mode:
              </span>
              <div
                role="radiogroup"
                aria-label="Research Reasoning Mode"
                className="inline-flex rounded-xl border border-slate-200 bg-white p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={reasoningMode === "standard"}
                  disabled={isSending}
                  onClick={() => onReasoningModeChange?.("standard")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    reasoningMode === "standard"
                      ? "bg-blue-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Standard Research</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={reasoningMode === "deep"}
                  disabled={isSending}
                  onClick={() => onReasoningModeChange?.("deep")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    reasoningMode === "deep"
                      ? "bg-violet-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Deep Research</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-600">
              <label htmlFor="research-topk-select" className="font-medium">
                Evidence Chunks:
              </label>
              <select
                id="research-topk-select"
                value={topK}
                disabled={isSending}
                onChange={(e) => onTopKChange?.(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value={6}>6 chunks (focused)</option>
                <option value={10}>10 chunks (balanced)</option>
                <option value={14}>14 chunks (broad)</option>
                <option value={16}>16 chunks (maximum)</option>
              </select>
            </div>
          </div>

          <p className="mt-2 text-xs text-slate-600">
            {reasoningMode === "deep" ? (
              <span>
                <strong className="text-violet-700">Deep Research:</strong>{" "}
                Decomposes multi-part questions, runs iterative multi-hop evidence evaluation, checks for cross-document contradictions and gaps, and synthesizes cited conclusions.
              </span>
            ) : (
              <span>
                <strong className="text-blue-700">Standard Research:</strong>{" "}
                Performs balanced multi-document semantic retrieval and fast single-pass grounded answer synthesis—ideal for everyday research lookups.
              </span>
            )}
          </p>
        </div>

        {/* Message History List */}
        <div className="min-h-[340px] max-h-[540px] space-y-5 overflow-y-auto px-5 py-5">
          {messagesTotalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
              <span>
                Showing page {messagesPage} of {messagesTotalPages} ({messagesTotal} messages)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={messagesPage <= 1 || isLoadingMoreMessages}
                  onClick={() => onLoadMessagePage?.(messagesPage - 1)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-100 disabled:opacity-40"
                >
                  Previous Page
                </button>
                <button
                  type="button"
                  disabled={
                    messagesPage >= messagesTotalPages || isLoadingMoreMessages
                  }
                  onClick={() => onLoadMessagePage?.(messagesPage + 1)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold hover:bg-slate-100 disabled:opacity-40"
                >
                  Next Page
                </button>
              </div>
            </div>
          )}

          {isLoadingSession ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
              <span>Loading research conversation...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                <BrainCircuit className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-base font-bold text-slate-900">
                Ask Across {attachedDocs.length} Research PDFs
              </h3>
              <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
                Every answer is grounded strictly in retrieved excerpts from your attached documents and returns verifiable page citations.
              </p>

              <div className="mx-auto mt-5 grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-3">
                {SAMPLE_QUESTIONS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={isSending || isByokBlocked}
                    onClick={() => submitQuestion(sample)}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/40 disabled:opacity-50"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const meta = msg.response_metadata || null;
              const isDeep = meta?.reasoning_mode === "deep";
              const metaExpanded = Boolean(expandedDeepMetaIds[msg.id]);

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-xs bg-blue-600 px-4 py-3 text-sm text-white shadow-xs">
                      <div className="mb-1 flex items-center justify-end gap-1.5 text-[11px] text-blue-100">
                        <span>You</span>
                        <span>•</span>
                        <span>{formatTime(msg.created_at)}</span>
                        <UserIcon className="h-3 w-3" aria-hidden="true" />
                      </div>
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="w-full max-w-[92%] space-y-3 rounded-2xl rounded-bl-xs border border-slate-200 bg-slate-50/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <span className="font-bold text-slate-900">
                          DocuMate Research AI
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isDeep
                              ? "bg-violet-100 text-violet-800"
                              : "bg-blue-100 text-blue-800"
                          }`}
                        >
                          {isDeep ? "Deep Research" : "Standard Research"}
                        </span>
                        {msg.model_used && (
                          <span className="text-[11px] text-slate-500">
                            {msg.model_used}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {formatTime(msg.created_at)}
                      </span>
                    </div>

                    {msg.insufficient_evidence && (
                      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                          aria-hidden="true"
                        />
                        <span>
                          Available passages across the active PDFs were limited or insufficient for a complete answer.
                        </span>
                      </div>
                    )}

                    {/* Distinct AI Synthesized Explanation Box */}
                    <div>
                      <p className="mb-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        AI Synthesized Response
                      </p>
                      <SafeFormattedText text={msg.content} />
                    </div>

                    {/* User-Safe Deep Reasoning Telemetry Summary (no private CoT) */}
                    {isDeep && meta && (
                      <div className="rounded-xl border border-violet-200/80 bg-white p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-violet-900">
                              Deep Reasoning Summary
                            </span>
                            {meta.evidence_coverage_status && (
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  COVERAGE_BADGES[meta.evidence_coverage_status] ||
                                  "border-slate-200 bg-slate-100 text-slate-700"
                                }`}
                              >
                                Coverage: {meta.evidence_coverage_status}
                              </span>
                            )}
                            {typeof meta.steps_executed === "number" && (
                              <span className="text-slate-600">
                                {meta.steps_executed} step(s)
                              </span>
                            )}
                            {typeof meta.documents_examined === "number" && (
                              <span className="text-slate-600">
                                • {meta.documents_examined} doc(s)
                              </span>
                            )}
                            {typeof meta.chunks_evaluated === "number" && (
                              <span className="text-slate-600">
                                • {meta.chunks_evaluated} chunks
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleDeepMeta(msg.id)}
                            className="inline-flex items-center gap-1 font-semibold text-violet-700 hover:text-violet-900"
                          >
                            <span>{metaExpanded ? "Hide steps" : "Inspect steps"}</span>
                            {metaExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>

                        {meta.timed_out_partial && (
                          <p className="mt-1.5 text-[11px] font-medium text-amber-700">
                            Deep reasoning reached its execution time budget and synthesized partial evidence.
                          </p>
                        )}

                        {metaExpanded && (
                          <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                            {Array.isArray(meta.step_plan_summary) &&
                              meta.step_plan_summary.length > 0 && (
                                <ul className="space-y-1">
                                  {meta.step_plan_summary.map((step) => (
                                    <li
                                      key={step.step_id}
                                      className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5"
                                    >
                                      <span className="text-slate-700">
                                        <strong className="capitalize">
                                          {String(step.category || "").replace(/_/g, " ")}
                                        </strong>
                                        : {step.purpose}
                                      </span>
                                      <span className="shrink-0 font-medium text-slate-500">
                                        {step.status} ({step.chunks_retrieved} chunks)
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}

                            {Array.isArray(meta.contradictions) &&
                              meta.contradictions.length > 0 && (
                                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                                  <p className="font-semibold">
                                    Cross-Document Conflicts Noted:
                                  </p>
                                  <ul className="mt-1 list-disc pl-4">
                                    {meta.contradictions.map((c, idx) => (
                                      <li key={`conf-${idx}`}>{c}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                            {Array.isArray(meta.missing_information) &&
                              meta.missing_information.length > 0 && (
                                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-slate-700">
                                  <p className="font-semibold">Evidence Gaps:</p>
                                  <ul className="mt-1 list-disc pl-4">
                                    {meta.missing_information.map((g, idx) => (
                                      <li key={`gap-${idx}`}>{g}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Distinct Retrieved Citations Section */}
                    {Array.isArray(msg.citations) && msg.citations.length > 0 && (
                      <div className="border-t border-slate-200/80 pt-3">
                        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                          <BookOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>
                            Verified Source Evidence ({msg.citations.length})
                          </span>
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {msg.citations.map((cit, idx) => {
                            const canPreview =
                              cit.document_available !== false &&
                              cit.preview_available !== false;
                            const pct = Math.round((cit.score || 0) * 100);
                            return (
                              <button
                                key={`${msg.id}-cit-${idx}`}
                                type="button"
                                onClick={() => canPreview && onSelectCitation?.(cit)}
                                disabled={!canPreview}
                                className={`rounded-xl border p-2.5 text-left text-xs transition-colors ${
                                  canPreview
                                    ? "border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/40"
                                    : "cursor-not-allowed border-slate-200 bg-slate-100 opacity-75"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-semibold text-slate-900">
                                    {cit.document_filename} • Page {cit.page_number}
                                  </span>
                                  <span className="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                                    {pct}%
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-500">
                                  <span>
                                    {cit.source_type === "ocr"
                                      ? "OCR Text"
                                      : "PDF Text"}
                                  </span>
                                  {!canPreview && (
                                    <span className="font-semibold text-rose-600">
                                      • Source deleted or unavailable
                                    </span>
                                  )}
                                </div>
                                {cit.excerpt && (
                                  <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-600">
                                    &ldquo;{cit.excerpt}&rdquo;
                                  </p>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {isSending && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-xs text-violet-950"
            >
              <Loader2
                className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-violet-700"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">
                  {reasoningMode === "deep"
                    ? "Running Deep Multi-Step Research..."
                    : "Retrieving Evidence & Synthesizing Answer..."}
                </p>
                <p className="mt-0.5 text-violet-800">
                  {reasoningMode === "deep"
                    ? "Preparing unindexed PDFs if needed, decomposing sub-questions, evaluating evidence across documents, and verifying citations."
                    : "Indexing pending documents if needed, retrieving balanced chunks across your PDFs, and verifying citations."}
                </p>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Question Composer */}
        <form
          onSubmit={handleFormSubmit}
          className="border-t border-slate-200 bg-slate-50/50 p-4"
        >
          {error && (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="research-question-input" className="sr-only">
                Ask a cross-document research question
              </label>
              <textarea
                id="research-question-input"
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isSending || isByokBlocked}
                placeholder={
                  isByokBlocked
                    ? "Configure your OpenAI API key in AI Settings to run research queries."
                    : "Ask a cross-document question... (Enter to send, Shift+Enter for new line)"
                }
                className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus:outline-none disabled:bg-slate-100"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!question.trim() || isSending || isByokBlocked}
              className="shrink-0"
            >
              {isSending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Researching...</span>
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Ask Research AI</span>
                </>
              )}
            </Button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3 text-emerald-600" aria-hidden="true" />
              Active mode:{" "}
              <strong>
                {reasoningMode === "deep" ? "Deep Research" : "Standard Research"}
              </strong>
            </span>
            <span>Enter to send • Shift+Enter for new line</span>
          </div>
        </form>
      </section>
    </div>
  );
}
