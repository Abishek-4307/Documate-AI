import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  KeyRound,
  Lightbulb,
  ListChecks,
  Loader2,
  Sparkles,
  Tag,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { getAiChatStatus, summarizePdf } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const LENGTH_OPTIONS = [
  {
    id: "short",
    label: "Short",
    description: "Concise executive brief with top highlights.",
  },
  {
    id: "medium",
    label: "Medium",
    description: "Balanced summary covering topics, findings, and takeaways.",
  },
  {
    id: "detailed",
    label: "Detailed",
    description: "Comprehensive analysis with dates, metrics, and conclusions.",
  },
];

function buildPlainTextSummary(result) {
  if (!result) return "";
  const sections = [
    `${result.document_filename} (${result.summary_length.toUpperCase()} SUMMARY)`,
    "",
    "Overview:",
    result.overview,
    "",
    "Executive Summary:",
    result.executive_summary,
  ];
  const appendList = (title, items) => {
    if (items && items.length > 0) {
      sections.push("", `${title}:`);
      items.forEach((item) => sections.push(`- ${item}`));
    }
  };
  appendList("Main Topics", result.main_topics);
  appendList("Important Points", result.important_points);
  appendList("Key Findings", result.key_findings);
  appendList("Important Dates & Figures", result.important_dates_and_figures);
  appendList("Conclusions", result.conclusions);
  if (result.page_references && result.page_references.length > 0) {
    sections.push(
      "",
      `Source Pages: ${result.page_references.map((r) => `Page ${r.page_number}`).join(", ")}`
    );
  }
  return sections.join("\n");
}

function SummaryBulletCard({ icon: Icon, title, items, accentClass = "text-blue-600" }) {
  if (!items || items.length === 0) {
    return null;
  }
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex items-center gap-2">
        <Icon className={`h-4 w-4 ${accentClass}`} aria-hidden="true" />
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      </div>
      <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700">
        {items.map((item, idx) => (
          <li key={`${title}-${idx}`} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AiSummarizerPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [summaryLength, setSummaryLength] = useState("medium");
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [activePageRef, setActivePageRef] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      try {
        const statusData = await getAiChatStatus();
        if (!cancelled) {
          setAiStatus(statusData);
        }
      } catch {
        // Defer error surfacing to user action if status check is unavailable
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  async function handleGenerateSummary(event) {
    event.preventDefault();
    if (!selectedDoc || isSummarizing || isByokBlocked) return;

    setIsSummarizing(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await summarizePdf({
        documentId: selectedDoc.id,
        summaryLength,
      });
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to generate AI summary for this PDF.");
    } finally {
      setIsSummarizing(false);
    }
  }

  async function handleCopySummary() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildPlainTextSummary(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="AI PDF Summarizer"
        description="Generate grounded executive summaries, key findings, important dates and figures, and verified page references from any uploaded PDF."
        icon={<Sparkles className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required to use AI PDF Summarizer."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your personal OpenAI API key in AI Settings to summarize PDFs using ${aiStatus.llm_model}.`}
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
          {/* Left Panel: Document Selector + Summary Length + Action */}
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
              onSubmit={handleGenerateSummary}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">2. Choose Summary Length</h2>
              <p className="mt-1 text-xs text-slate-500">
                Select how concise or comprehensive the summary should be.
              </p>

              <div className="mt-4 space-y-2.5" role="radiogroup" aria-label="Summary length">
                {LENGTH_OPTIONS.map((option) => {
                  const selected = summaryLength === option.id;
                  return (
                    <label
                      key={option.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                        selected
                          ? "border-violet-400 bg-violet-50/70"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="summaryLength"
                        value={option.id}
                        checked={selected}
                        onChange={() => setSummaryLength(option.id)}
                        disabled={isSummarizing}
                        className="mt-0.5 h-4 w-4 accent-violet-600"
                      />
                      <div>
                        <p className="text-xs font-bold text-slate-900">{option.label}</p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {option.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedDoc && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
                  <p className="truncate font-semibold text-slate-900" title={selectedDoc.original_filename}>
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
                  disabled={!selectedDoc || isByokBlocked || isSummarizing}
                >
                  {isSummarizing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Generating Summary...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>Generate Summary</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          </aside>

          {/* Right Panel: Error, Loading, Empty State, or Structured Summary */}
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

            {isSummarizing && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Analyzing & Summarizing PDF...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Extracting text (running OCR automatically on scanned pages if needed) and
                  synthesizing structured insights using your OpenAI key.
                </p>
              </section>
            )}

            {!isSummarizing && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to summarize ${selectedDoc.original_filename}`
                    : "Select a PDF to Summarize"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose a PDF document on the left, pick Short, Medium, or Detailed depth, and
                  click <strong>Generate Summary</strong> to review topics, key findings, dates, and
                  cited pages.
                </p>
              </section>
            )}

            {!isSummarizing && result && (
              <div className="space-y-5">
                {/* Summary Header Card */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800 uppercase">
                          {result.summary_length} Summary
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.map_reduce_used && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            Multi-Chunk Synthesis
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 truncate text-lg font-bold text-slate-900">
                        {result.document_filename}
                      </h2>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopySummary}
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Summary</span>
                        </>
                      )}
                    </Button>
                  </div>

                  {result.insufficient_information && (
                    <div
                      role="status"
                      className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>
                        This document did not provide enough coherent content for full summarization.
                        No unverified details were invented.
                      </span>
                    </div>
                  )}

                  <div className="mt-5 space-y-4">
                    <div>
                      <h3 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                        Document Overview
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-800">
                        {result.overview}
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      <h3 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                        Executive Summary
                      </h3>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                        {result.executive_summary}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Main Topics Pills */}
                {result.main_topics && result.main_topics.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <Tag className="h-4 w-4 text-violet-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">Main Topics</h3>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {result.main_topics.map((topic, idx) => (
                        <span
                          key={`topic-${idx}`}
                          className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-800"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <SummaryBulletCard
                    icon={ListChecks}
                    title="Important Points"
                    items={result.important_points}
                    accentClass="text-blue-600"
                  />
                  <SummaryBulletCard
                    icon={Lightbulb}
                    title="Key Findings"
                    items={result.key_findings}
                    accentClass="text-amber-600"
                  />
                  <SummaryBulletCard
                    icon={CalendarClock}
                    title="Important Dates & Figures"
                    items={result.important_dates_and_figures}
                    accentClass="text-emerald-600"
                  />
                  <SummaryBulletCard
                    icon={CheckCircle2}
                    title="Conclusions"
                    items={result.conclusions}
                    accentClass="text-violet-600"
                  />
                </div>

                {/* Source Page References */}
                {result.page_references && result.page_references.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <BookOpen className="h-4 w-4 text-violet-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Source Page References
                      </h3>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Click any page reference to inspect the rendered PDF page and note.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {result.page_references.map((ref) => (
                        <button
                          key={`sum-page-${ref.page_number}`}
                          type="button"
                          onClick={() =>
                            setActivePageRef({
                              document_id: result.document_id,
                              document_filename: result.document_filename,
                              page_number: ref.page_number,
                              source_type: ref.source_type,
                              excerpt: ref.note || "Referenced in generated AI summary.",
                            })
                          }
                          title={ref.note || `Inspect Page ${ref.page_number}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50/50 px-3 py-1.5 text-xs font-semibold text-violet-800 transition-colors hover:border-violet-400 hover:bg-violet-100/70"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Page {ref.page_number}</span>
                          {ref.note && (
                            <span className="max-w-[180px] truncate font-normal text-slate-600">
                              — {ref.note}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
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
