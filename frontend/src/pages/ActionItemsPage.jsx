import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileText,
  KeyRound,
  ListChecks,
  Loader2,
  Repeat,
  UserCheck,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { extractPdfActionItems, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const PRIORITY_STYLES = {
  HIGH: "border-rose-200 bg-rose-50 text-rose-800",
  MEDIUM: "border-amber-200 bg-amber-50 text-amber-800",
  LOW: "border-slate-200 bg-slate-100 text-slate-700",
  UNSPECIFIED: "border-slate-200 bg-slate-50 text-slate-500",
};

const STATUS_STYLES = {
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  IN_PROGRESS: "bg-blue-50 text-blue-700 border-blue-200",
  COMPLETED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  NOT_SPECIFIED: "bg-slate-100 text-slate-600 border-slate-200",
};

const DEADLINE_TYPE_LABELS = {
  EXPLICIT_DATE: "Explicit Date",
  RELATIVE_DATE: "Relative Deadline",
  RECURRING: "Recurring",
  NO_DEADLINE: "No Deadline",
};

const OBLIGATION_LABELS = {
  MANDATORY: "Mandatory",
  RECOMMENDED: "Recommended",
  CONDITIONAL: "Conditional",
};

const FOLLOW_UP_LABELS = {
  DOCUMENT_SUBMISSION: "Document Submission",
  PAYMENT: "Payment",
  APPROVAL: "Approval",
  CONTACT: "Contact",
  MEETING: "Meeting",
  CONDITION: "Condition",
  OTHER: "Follow-Up",
};

function buildReadableActionReport(result) {
  if (!result) return "";
  const lines = [
    `${result.document_filename} — ACTION ITEMS & DEADLINES`,
    ...(result.reference_date
      ? [`Document Reference Date: ${result.reference_date}`]
      : []),
  ];

  if (result.action_items?.length > 0) {
    lines.push("", `ACTION ITEMS (${result.action_items.length}):`);
    result.action_items.forEach((item) => {
      const owner = item.assigned_to || "Unassigned";
      const dl = item.deadline_text
        ? `${item.deadline_text}${item.deadline ? ` (${item.deadline})` : ""}${
            item.deadline_timezone ? ` [${item.deadline_timezone}]` : ""
          }`
        : "No deadline";
      const pages = item.source_page_references?.length
        ? ` [Pages: ${item.source_page_references.join(", ")}]`
        : "";
      lines.push(
        `- [${item.id} | ${item.priority} | ${item.status}] ${item.title} — Assigned: ${owner} | Deadline: ${dl} (${
          DEADLINE_TYPE_LABELS[item.deadline_type] || item.deadline_type
        })${pages}`
      );
      lines.push(`  ${item.description}`);
    });
  }

  if (result.recurring_actions?.length > 0) {
    lines.push("", `RECURRING ACTIONS (${result.recurring_actions.length}):`);
    result.recurring_actions.forEach((rec) => {
      lines.push(`- ${rec.title} (${rec.cadence}): ${rec.description}`);
    });
  }

  if (result.follow_up_requirements?.length > 0) {
    lines.push(
      "",
      `FOLLOW-UP REQUIREMENTS (${result.follow_up_requirements.length}):`
    );
    result.follow_up_requirements.forEach((fu) => {
      lines.push(
        `- [${FOLLOW_UP_LABELS[fu.category] || fu.category}] ${fu.description}${
          fu.deadline_text ? ` (${fu.deadline_text})` : ""
        }`
      );
    });
  }

  if (result.important_notes?.length > 0) {
    lines.push("", "IMPORTANT NOTES:");
    result.important_notes.forEach((note) => lines.push(`- ${note}`));
  }

  return lines.join("\n");
}

export default function ActionItemsPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [activePageRef, setActivePageRef] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      try {
        const data = await getAiChatStatus();
        if (!cancelled) {
          setAiStatus(data);
        }
      } catch {
        // Error surfaced on extraction trigger
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setCopied(false);
  }

  async function handleExtract(event) {
    event.preventDefault();
    if (!selectedDoc || isExtracting || isByokBlocked) return;

    setIsExtracting(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await extractPdfActionItems(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(
        err?.message || "Unable to extract action items from this PDF."
      );
    } finally {
      setIsExtracting(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableActionReport(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  function handleDownloadJson() {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const stem = (result.document_filename || "document").replace(/\.pdf$/i, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${stem}_action_items.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function openPagePreview(pageNum, excerpt) {
    if (!result) return;
    setActivePageRef({
      document_id: result.document_id,
      document_filename: result.document_filename,
      page_number: pageNum,
      source_type:
        result.ocr_pages_count > 0 && result.digital_pages_count === 0
          ? "ocr"
          : "digital_text",
      excerpt,
    });
  }

  const hasAnyItems = result
    ? Boolean(
        result.action_items?.length ||
          result.upcoming_deadlines?.length ||
          result.recurring_actions?.length ||
          result.follow_up_requirements?.length
      )
    : false;

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Action Items & Deadlines"
        description="Extract tasks, responsibilities, explicit and relative due dates, recurring obligations, and follow-up requirements backed by PDF page citations."
        icon={<ListChecks className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for Action Items & Deadline Extraction."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to extract action items using ${aiStatus.llm_model}.`}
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
          {/* Left Panel */}
          <aside className="space-y-6 lg:col-span-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">1. Select PDF Document</h2>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
                  Private Library
                </span>
              </div>
              <DocumentSelector
                multiple={false}
                selectedIds={selectedDoc ? [selectedDoc.id] : []}
                onSelectSingle={handleSelectDocument}
              />
            </section>

            <form
              onSubmit={handleExtract}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">
                2. Extract Tasks &amp; Deadlines
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Preserves exact deadline wording, distinguishes relative vs explicit dates,
                never invents unstated dates or assignees, and supports scanned OCR PDFs.
              </p>

              {selectedDoc && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
                  <p
                    className="truncate font-semibold text-slate-900"
                    title={selectedDoc.original_filename}
                  >
                    {selectedDoc.original_filename}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {selectedDoc.page_count} pages · {formatFileSize(selectedDoc.file_size)}
                  </p>
                </div>
              )}

              <div className="mt-5">
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="w-full"
                  disabled={!selectedDoc || isByokBlocked || isExtracting}
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Extracting Action Items...</span>
                    </>
                  ) : (
                    <>
                      <ListChecks className="h-4 w-4" aria-hidden="true" />
                      <span>Extract Action Items</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          </aside>

          {/* Right Panel */}
          <main className="space-y-6 lg:col-span-8">
            {error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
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

            {isExtracting && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Extracting Action Items &amp; Deadlines...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Scanning obligations, due dates, assignees, recurring tasks, and follow-ups with
                  OCR fallback when needed.
                </p>
              </section>
            )}

            {!isExtracting && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to scan ${selectedDoc.original_filename}`
                    : "Select a PDF for Action Items & Deadlines"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose any uploaded PDF on the left and click{" "}
                  <strong>Extract Action Items</strong> to track tasks, deadlines, assignees,
                  recurring duties, and follow-ups.
                </p>
              </section>
            )}

            {!isExtracting && result && (
              <div className="space-y-5">
                {/* Summary Header */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                          {result.action_items?.length || 0} Action Items
                        </span>
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                          {result.upcoming_deadlines?.length || 0} Deadlines
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.reference_date && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                            Ref Date: {result.reference_date}
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 truncate text-lg font-bold text-slate-900">
                        {result.document_filename}
                      </h2>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Report</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleDownloadJson}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download JSON</span>
                      </Button>
                    </div>
                  </div>
                </section>

                {/* Empty / No Action Items Notice */}
                {(!hasAnyItems || result.insufficient_information) && (
                  <section
                    role="status"
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">
                          No actionable obligations or deadlines were found in this PDF.
                        </p>
                        <p className="mt-1 text-xs text-amber-900">
                          DocuMate AI reports empty lists rather than turning descriptive prose into
                          synthetic tasks or inventing deadlines.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Deadlines Schedule Card */}
                {result.upcoming_deadlines?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <CalendarClock className="h-4 w-4 text-violet-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Deadlines &amp; Due Dates ({result.upcoming_deadlines.length})
                        </h3>
                      </div>
                    </div>

                    <ul className="mt-3 divide-y divide-slate-100">
                      {result.upcoming_deadlines.map((dl, idx) => (
                        <li
                          key={`dl-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-900">{dl.title}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                              <span className="font-medium text-slate-800">
                                {dl.deadline_text}
                              </span>
                              {dl.deadline && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                                  {dl.deadline}
                                </span>
                              )}
                              {dl.deadline_timezone && (
                                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">
                                  {dl.deadline_timezone}
                                </span>
                              )}
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                {DEADLINE_TYPE_LABELS[dl.deadline_type] || dl.deadline_type}
                              </span>
                              {dl.temporal_relation && dl.temporal_relation !== "UNDETERMINED" && (
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    dl.temporal_relation === "PAST"
                                      ? "bg-rose-50 text-rose-700"
                                      : "bg-emerald-50 text-emerald-700"
                                  }`}
                                >
                                  {dl.temporal_relation}
                                </span>
                              )}
                            </div>
                          </div>

                          {dl.source_page_references?.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {dl.source_page_references.map((p) => (
                                <button
                                  key={`dl-${idx}-p${p}`}
                                  type="button"
                                  onClick={() => openPagePreview(p, dl.deadline_text)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-0.5 text-xs font-semibold text-violet-800 hover:border-violet-400"
                                >
                                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                                  <span>Page {p}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Action Items List */}
                {result.action_items?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-blue-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Extracted Action Items ({result.action_items.length})
                        </h3>
                      </div>
                    </div>

                    <ul className="mt-3 divide-y divide-slate-100">
                      {result.action_items.map((item) => {
                        const prioCls =
                          PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.UNSPECIFIED;
                        const statusCls =
                          STATUS_STYLES[item.status] || STATUS_STYLES.NOT_SPECIFIED;
                        return (
                          <li key={item.id} className="py-4 first:pt-1 last:pb-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                                  {item.id}
                                </span>
                                <h4 className="text-sm font-bold text-slate-900">
                                  {item.title}
                                </h4>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${prioCls}`}
                                >
                                  {item.priority}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusCls}`}
                                >
                                  {item.status.replace("_", " ")}
                                </span>
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                  {OBLIGATION_LABELS[item.obligation_type] || item.obligation_type}
                                </span>
                              </div>
                            </div>

                            <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                              {item.description}
                            </p>

                            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1">
                                <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                                <span>
                                  Assigned:{" "}
                                  <strong className="font-semibold text-slate-800">
                                    {item.assigned_to || "Unassigned"}
                                  </strong>
                                </span>
                              </span>

                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3.5 w-3.5 text-slate-400" />
                                <span>
                                  Deadline:{" "}
                                  <strong className="font-semibold text-slate-800">
                                    {item.deadline_text || "None"}
                                  </strong>
                                  {item.deadline ? ` (${item.deadline})` : ""}
                                  {item.deadline_timezone ? ` ${item.deadline_timezone}` : ""}
                                </span>
                              </span>

                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                {DEADLINE_TYPE_LABELS[item.deadline_type] || item.deadline_type}
                              </span>
                            </div>

                            {item.supporting_text && (
                              <blockquote className="mt-2.5 rounded-lg border-l-2 border-violet-300 bg-slate-50 px-3 py-1.5 text-[11px] italic text-slate-600">
                                “{item.supporting_text}”
                              </blockquote>
                            )}

                            {item.source_page_references?.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {item.source_page_references.map((pageNum) => (
                                  <button
                                    key={`${item.id}-p${pageNum}`}
                                    type="button"
                                    onClick={() =>
                                      openPagePreview(
                                        pageNum,
                                        item.supporting_text || item.description
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-0.5 text-xs font-semibold text-violet-800 hover:border-violet-400"
                                  >
                                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                                    <span>Page {pageNum}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {/* Recurring Actions */}
                {result.recurring_actions?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                      <Repeat className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Recurring Actions ({result.recurring_actions.length})
                      </h3>
                    </div>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {result.recurring_actions.map((rec, idx) => (
                        <li key={`rec-${idx}`} className="py-3 first:pt-1 last:pb-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-bold text-slate-900">{rec.title}</span>
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              {rec.cadence}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-600">{rec.description}</p>
                          {rec.source_page_references?.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {rec.source_page_references.map((p) => (
                                <button
                                  key={`rec-${idx}-p${p}`}
                                  type="button"
                                  onClick={() => openPagePreview(p, rec.supporting_text || rec.description)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2 py-0.5 text-xs font-semibold text-violet-800"
                                >
                                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                                  <span>Page {p}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Follow-Up Requirements & Notes */}
                {result.follow_up_requirements?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                      <ClipboardCheck className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Follow-Up Requirements ({result.follow_up_requirements.length})
                      </h3>
                    </div>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {result.follow_up_requirements.map((fu, idx) => (
                        <li key={`fu-${idx}`} className="py-3 first:pt-1 last:pb-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700">
                              {FOLLOW_UP_LABELS[fu.category] || fu.category}
                            </span>
                            {fu.counterparty && (
                              <span className="text-xs font-semibold text-slate-700">
                                {fu.counterparty}
                              </span>
                            )}
                            {fu.deadline_text && (
                              <span className="text-xs text-slate-500">· {fu.deadline_text}</span>
                            )}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-700">
                            {fu.description}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {result.important_notes?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-slate-900">Important Notes</h3>
                    <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs text-slate-700">
                      {result.important_notes.map((note, idx) => (
                        <li key={`note-${idx}`}>{note}</li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <CitedPagePreviewModal
        citation={activePageRef}
        onClose={() => setActivePageRef(null)}
      />
    </div>
  );
}
