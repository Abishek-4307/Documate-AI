import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  Eye,
  FileText,
  KeyRound,
  Lightbulb,
  Loader2,
  ShieldAlert,
  Sparkles,
  TrendingDown,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { extractPdfInsights, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const INSIGHT_SECTIONS = [
  {
    key: "key_takeaways",
    title: "Key Takeaways",
    icon: Sparkles,
    accentCls: "text-violet-600",
  },
  {
    key: "critical_observations",
    title: "Critical Observations",
    icon: Eye,
    accentCls: "text-blue-600",
  },
  {
    key: "risks_and_concerns",
    title: "Risks & Concerns",
    icon: ShieldAlert,
    accentCls: "text-rose-600",
    subtitle: "Document-grounded observations only; not professional legal, medical, or financial advice.",
  },
  {
    key: "strengths",
    title: "Strengths",
    icon: CheckCircle2,
    accentCls: "text-emerald-600",
  },
  {
    key: "weaknesses",
    title: "Weaknesses",
    icon: TrendingDown,
    accentCls: "text-amber-600",
  },
  {
    key: "opportunities",
    title: "Opportunities",
    icon: Compass,
    accentCls: "text-indigo-600",
  },
];

const IMPORTANCE_BADGES = {
  high: "border-rose-200 bg-rose-50 text-rose-800",
  medium: "border-amber-200 bg-amber-50 text-amber-800",
  low: "border-slate-200 bg-slate-100 text-slate-700",
};

function buildReadableInsightsReport(result) {
  if (!result) return "";
  const lines = [
    `${result.document_filename} — IMPORTANT POINTS & INSIGHTS`,
    "",
    "OVERALL INSIGHT:",
    result.overall_insight,
  ];

  INSIGHT_SECTIONS.forEach((sec) => {
    const items = result[sec.key] || [];
    if (items.length > 0) {
      lines.push("", `${sec.title.toUpperCase()} (${items.length}):`);
      items.forEach((item) => {
        const pages = item.page_references?.length
          ? ` [Pages: ${item.page_references.join(", ")}]`
          : "";
        lines.push(
          `- [${item.importance.toUpperCase()} · ${item.basis}] ${item.title}: ${item.description}${pages}`
        );
      });
    }
  });

  if (result.important_figures?.length > 0) {
    lines.push(
      "",
      `IMPORTANT NUMBERS & FIGURES (${result.important_figures.length}):`
    );
    result.important_figures.forEach((fig) => {
      const pages = fig.page_references?.length
        ? ` [Pages: ${fig.page_references.join(", ")}]`
        : "";
      lines.push(
        `- [${fig.importance.toUpperCase()}] ${fig.label}: ${fig.value} — ${fig.context}${pages}`
      );
    });
  }

  return lines.join("\n");
}

export default function ImportantInsightsPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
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
        // Defer error messaging to explicit user submission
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

  async function handleAnalyze(event) {
    event.preventDefault();
    if (!selectedDoc || isAnalyzing || isByokBlocked) return;

    setIsAnalyzing(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await extractPdfInsights(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to extract insights from this PDF.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableInsightsReport(result));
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
    anchor.download = `${stem}_insights.json`;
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

  const totalFindingsCount = result
    ? INSIGHT_SECTIONS.reduce(
        (sum, sec) => sum + ((result[sec.key] || []).length || 0),
        0
      ) + ((result.important_figures || []).length || 0)
    : 0;

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Important Points & Insights"
        description="Uncover key takeaways, critical observations, risks, strengths, weaknesses, opportunities, and standout figures backed by clickable PDF page citations."
        icon={<Lightbulb className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for AI Important Points & Insights."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to extract insights using ${aiStatus.llm_model}.`}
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
              onSubmit={handleAnalyze}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">2. Analyze Document</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Extracts prioritized insights across 7 categories with OCR fallback on scanned
                pages and strict evidence grounding.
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
                  disabled={!selectedDoc || isByokBlocked || isAnalyzing}
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Analyzing Document...</span>
                    </>
                  ) : (
                    <>
                      <Lightbulb className="h-4 w-4" aria-hidden="true" />
                      <span>Analyze Document</span>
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

            {isAnalyzing && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Extracting Important Points &amp; Insights...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Reading digital and OCR pages, surfacing takeaways, risks, opportunities, and
                  standout figures without inventing unsupported claims.
                </p>
              </section>
            )}

            {!isAnalyzing && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to analyze ${selectedDoc.original_filename}`
                    : "Select a PDF for Important Points & Insights"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose any uploaded PDF on the left and click <strong>Analyze Document</strong>{" "}
                  to see executive takeaways, observations, risks, strengths, weaknesses,
                  opportunities, and key figures.
                </p>
              </section>
            )}

            {!isAnalyzing && result && (
              <div className="space-y-5">
                {/* Overall Insight Header Card */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                          {totalFindingsCount}{" "}
                          {totalFindingsCount === 1 ? "Insight" : "Insights & Figures"}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.representative_sampling_used && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            Multi-Section Synthesis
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

                  <div className="mt-4 rounded-xl border border-violet-100 bg-violet-50/40 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-violet-800">
                      Overall Insight
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-800">
                      {result.overall_insight}
                    </p>
                  </div>
                </section>

                {/* Insufficient / Empty Insights Notice */}
                {(result.insufficient_information || totalFindingsCount === 0) && (
                  <section
                    role="status"
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">
                          Limited or insufficient actionable content detected.
                        </p>
                        <p className="mt-1 text-xs text-amber-900">
                          DocuMate AI leaves insight categories empty rather than inventing
                          unsupported risks, strengths, or metrics.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Structured Insight Categories */}
                {INSIGHT_SECTIONS.map((sec) => {
                  const items = result[sec.key] || [];
                  if (items.length === 0) return null;
                  const Icon = sec.icon;
                  return (
                    <section
                      key={sec.key}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <Icon className={`h-4 w-4 ${sec.accentCls}`} aria-hidden="true" />
                            <h3 className="text-sm font-bold text-slate-900">{sec.title}</h3>
                          </div>
                          {sec.subtitle && (
                            <p className="mt-0.5 text-[11px] text-slate-500">{sec.subtitle}</p>
                          )}
                        </div>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                          {items.length}
                        </span>
                      </div>

                      <ul className="mt-3 divide-y divide-slate-100">
                        {items.map((item, idx) => {
                          const impCls =
                            IMPORTANCE_BADGES[item.importance] || IMPORTANCE_BADGES.medium;
                          return (
                            <li
                              key={`${sec.key}-${idx}`}
                              className="py-3.5 first:pt-1 last:pb-1"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <h4 className="text-sm font-bold text-slate-900">
                                  {item.title}
                                </h4>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${impCls}`}
                                  >
                                    {item.importance} importance
                                  </span>
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium capitalize text-slate-600">
                                    {item.basis === "interpretation"
                                      ? "Interpretation"
                                      : "Evidence"}
                                  </span>
                                </div>
                              </div>

                              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                                {item.description}
                              </p>

                              {item.page_references?.length > 0 && (
                                <div className="mt-2.5 flex flex-wrap gap-1.5">
                                  {item.page_references.map((pageNum) => (
                                    <button
                                      key={`${sec.key}-${idx}-p${pageNum}`}
                                      type="button"
                                      onClick={() =>
                                        openPagePreview(
                                          pageNum,
                                          `${item.title}: ${item.description}`
                                        )
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-0.5 text-xs font-semibold text-violet-800 transition-colors hover:border-violet-400 hover:bg-violet-100/70"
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
                  );
                })}

                {/* Important Numbers & Figures */}
                {result.important_figures?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <BarChart3 className="h-4 w-4 text-cyan-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Important Numbers &amp; Figures
                        </h3>
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {result.important_figures.length}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {result.important_figures.map((fig, idx) => {
                        const impCls =
                          IMPORTANCE_BADGES[fig.importance] || IMPORTANCE_BADGES.medium;
                        return (
                          <article
                            key={`fig-${idx}`}
                            className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-600">
                                {fig.label}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${impCls}`}
                              >
                                {fig.importance} importance
                              </span>
                            </div>
                            <p className="mt-1.5 text-lg font-bold text-slate-900">{fig.value}</p>
                            <p className="mt-1 text-xs leading-relaxed text-slate-600">
                              {fig.context}
                            </p>
                            {fig.page_references?.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {fig.page_references.map((pageNum) => (
                                  <button
                                    key={`fig-${idx}-p${pageNum}`}
                                    type="button"
                                    onClick={() =>
                                      openPagePreview(
                                        pageNum,
                                        `${fig.label}: ${fig.value} — ${fig.context}`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-violet-800 transition-colors hover:border-violet-400"
                                  >
                                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                                    <span>Page {pageNum}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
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
