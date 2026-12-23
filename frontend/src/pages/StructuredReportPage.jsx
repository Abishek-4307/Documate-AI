import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  Info,
  KeyRound,
  Loader2,
  ScrollText,
  Sparkles,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import {
  exportPdfReport,
  generatePdfReport,
  getAiChatStatus,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

export const REPORT_TYPES = [
  {
    id: "EXECUTIVE_SUMMARY",
    label: "Executive Summary",
    description: "Concise decision-ready brief covering overview, summary, key insights, and conclusion.",
    defaults: {
      include_document_overview: true,
      include_summary: true,
      include_key_information: false,
      include_insights: true,
      include_action_items: false,
      include_financial_information: false,
      include_conclusion: true,
    },
  },
  {
    id: "DETAILED_DOCUMENT_ANALYSIS",
    label: "Detailed Document Analysis",
    description: "Comprehensive report across all 7 structured analytical sections.",
    defaults: {
      include_document_overview: true,
      include_summary: true,
      include_key_information: true,
      include_insights: true,
      include_action_items: true,
      include_financial_information: true,
      include_conclusion: true,
    },
  },
  {
    id: "FINANCIAL_REPORT",
    label: "Financial Report",
    description: "Focuses on amounts, payments, taxes, obligations, insights, and next steps.",
    defaults: {
      include_document_overview: true,
      include_summary: true,
      include_key_information: false,
      include_insights: true,
      include_action_items: true,
      include_financial_information: true,
      include_conclusion: true,
    },
  },
  {
    id: "LEGAL_DOCUMENT_REPORT",
    label: "Legal Document Report",
    description: "Surfaces parties, key terms, document-grounded risks, obligations, and review gaps.",
    defaults: {
      include_document_overview: true,
      include_summary: false,
      include_key_information: true,
      include_insights: true,
      include_action_items: true,
      include_financial_information: false,
      include_conclusion: true,
    },
  },
  {
    id: "ACTION_ITEMS_REPORT",
    label: "Action Items Report",
    description: "Focused checklist of required tasks, assignees, priorities, deadlines, and follow-ups.",
    defaults: {
      include_document_overview: true,
      include_summary: false,
      include_key_information: false,
      include_insights: false,
      include_action_items: true,
      include_financial_information: false,
      include_conclusion: true,
    },
  },
  {
    id: "DOCUMENT_REVIEW_REPORT",
    label: "Document Review Report",
    description: "Highlights review notes, gaps, strengths, weaknesses, and recommended follow-up.",
    defaults: {
      include_document_overview: true,
      include_summary: true,
      include_key_information: false,
      include_insights: true,
      include_action_items: true,
      include_financial_information: false,
      include_conclusion: true,
    },
  },
  {
    id: "CUSTOM_REPORT",
    label: "Custom Report",
    description: "Tailored report guided by your custom focus instructions and section choices.",
    defaults: {
      include_document_overview: true,
      include_summary: true,
      include_key_information: true,
      include_insights: true,
      include_action_items: false,
      include_financial_information: false,
      include_conclusion: true,
    },
  },
];

const SECTION_TOGGLES = [
  { key: "include_document_overview", label: "Document Overview" },
  { key: "include_summary", label: "Executive Summary" },
  { key: "include_key_information", label: "Key Information" },
  { key: "include_insights", label: "Important Insights" },
  { key: "include_action_items", label: "Action Items" },
  { key: "include_financial_information", label: "Financial Information" },
  { key: "include_conclusion", label: "Conclusion" },
];

const IMPORTANCE_BADGES = {
  HIGH: "border-rose-200 bg-rose-50 text-rose-800",
  MEDIUM: "border-amber-200 bg-amber-50 text-amber-800",
  LOW: "border-slate-200 bg-slate-100 text-slate-700",
};

function buildReadableReportText(report) {
  if (!report) return "";
  const lines = [
    report.report_title,
    `Source PDF: ${report.document?.filename} | Type: ${report.report_type} | Generated: ${report.generated_at}`,
  ];

  (report.sections || []).forEach((sec) => {
    const pages = sec.page_references?.length
      ? ` [Pages: ${sec.page_references.join(", ")}]`
      : "";
    lines.push("", `## ${sec.title} [${sec.basis}]${pages}`, sec.content);
    (sec.items || []).forEach((it) => {
      const val = it.value ? ` (${it.value})` : "";
      lines.push(`- [${it.importance}] ${it.label}${val}: ${it.detail}`);
    });
  });

  if (report.key_findings?.length) {
    lines.push("", "KEY FINDINGS:");
    report.key_findings.forEach((f) => lines.push(`- ${f}`));
  }
  if (report.important_warnings?.length) {
    lines.push("", "IMPORTANT WARNINGS:");
    report.important_warnings.forEach((w) => lines.push(`- ${w}`));
  }
  if (report.limitations?.length) {
    lines.push("", "LIMITATIONS:");
    report.limitations.forEach((l) => lines.push(`- ${l}`));
  }

  return lines.join("\n");
}

export default function StructuredReportPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [reportType, setReportType] = useState("EXECUTIVE_SUMMARY");
  const [sectionFlags, setSectionFlags] = useState(
    REPORT_TYPES[0].defaults
  );
  const [customInstructions, setCustomInstructions] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [exportingFormat, setExportingFormat] = useState(null);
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
        // Error surfaced on explicit action
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);
  const enabledCount = Object.values(sectionFlags).filter(Boolean).length;

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setCopied(false);
  }

  function handleChangeReportType(nextType) {
    setReportType(nextType);
    const found = REPORT_TYPES.find((t) => t.id === nextType);
    if (found) {
      setSectionFlags({ ...found.defaults });
    }
    setError("");
  }

  function toggleSection(key) {
    setSectionFlags((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }

  async function handleGenerate(event) {
    event.preventDefault();
    if (!selectedDoc || isGenerating || isByokBlocked) return;
    if (enabledCount === 0) {
      setError("Please keep at least one report section enabled.");
      return;
    }

    setIsGenerating(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await generatePdfReport({
        document_id: selectedDoc.id,
        report_type: reportType,
        custom_instructions: customInstructions.trim() || null,
        ...sectionFlags,
      });
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to generate structured report.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableReportText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  async function handleExport(exportFormat) {
    if (!result || exportingFormat) return;
    setExportingFormat(exportFormat);
    setError("");
    try {
      const { blob, filename } = await exportPdfReport(result, exportFormat);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      const stem = (result.document?.filename || "document").replace(/\.pdf$/i, "");
      anchor.download =
        filename || `${stem}_${result.report_type.toLowerCase()}_report.${exportFormat}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.message || `Unable to export ${exportFormat.toUpperCase()} report.`);
    } finally {
      setExportingFormat(null);
    }
  }

  function openPagePreview(pageNum, excerpt) {
    if (!result?.document) return;
    setActivePageRef({
      document_id: result.document.document_id,
      document_filename: result.document.filename,
      page_number: pageNum,
      source_type:
        result.document.ocr_pages_count > 0 &&
        result.document.digital_pages_count === 0
          ? "ocr"
          : "digital_text",
      excerpt,
    });
  }

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="AI Structured Reports"
        description="Generate customizable executive, financial, legal, review, or action-item reports from any uploaded PDF and export to JSON, TXT, CSV, or PDF."
        icon={<ScrollText className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for AI Structured Reports."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to generate structured reports using ${aiStatus.llm_model}.`}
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
              onSubmit={handleGenerate}
              className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div>
                <label
                  htmlFor="report-type-select"
                  className="block text-sm font-bold text-slate-900"
                >
                  2. Report Template
                </label>
                <select
                  id="report-type-select"
                  value={reportType}
                  onChange={(e) => handleChangeReportType(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-violet-500 focus:outline-none"
                >
                  {REPORT_TYPES.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                  {REPORT_TYPES.find((t) => t.id === reportType)?.description}
                </p>
              </div>

              <div>
                <p className="text-xs font-bold text-slate-800">
                  3. Included Sections ({enabledCount})
                </p>
                <div className="mt-2 space-y-1.5">
                  {SECTION_TOGGLES.map((sec) => (
                    <label
                      key={sec.key}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(sectionFlags[sec.key])}
                        onChange={() => toggleSection(sec.key)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                      />
                      <span>{sec.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="custom-report-instructions"
                  className="block text-xs font-bold text-slate-800"
                >
                  4. Custom Focus Instructions (Optional)
                </label>
                <textarea
                  id="custom-report-instructions"
                  rows={3}
                  maxLength={800}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="e.g., Highlight renewal clauses and penalty caps for finance leadership."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                />
                <p className="mt-1 text-right text-[10px] text-slate-400">
                  {customInstructions.length}/800
                </p>
              </div>

              {selectedDoc && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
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

              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full"
                disabled={!selectedDoc || isByokBlocked || isGenerating}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Generating Report...</span>
                  </>
                ) : (
                  <>
                    <ScrollText className="h-4 w-4" aria-hidden="true" />
                    <span>Generate Report</span>
                  </>
                )}
              </Button>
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

            {isGenerating && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Generating Structured Report...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Compiling enabled report sections, verifying page citations, and masking
                  sensitive identifiers safely.
                </p>
              </section>
            )}

            {!isGenerating && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to generate report for ${selectedDoc.original_filename}`
                    : "Select a PDF to Generate a Structured Report"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Pick a report template and section mix on the left, then click{" "}
                  <strong>Generate Report</strong> to review and export as JSON, TXT, CSV, or PDF.
                </p>
              </section>
            )}

            {!isGenerating && result && (
              <div className="space-y-5">
                {/* Report Header & Multi-Format Export Controls */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                          {result.report_type.replace(/_/g, " ")}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.document.total_pages} pages (
                          {result.document.digital_pages_count} digital ·{" "}
                          {result.document.ocr_pages_count} OCR)
                        </span>
                        {result.representative_sampling_used && (
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                            Representative Sampling Used
                          </span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-xl font-bold text-slate-900">
                        {result.report_title}
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Source: <strong className="text-slate-700">{result.document.filename}</strong>{" "}
                        · Generated {result.generated_at}
                      </p>
                    </div>
                  </div>

                  {/* Export & Copy Toolbar */}
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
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
                    {["json", "txt", "csv", "pdf"].map((fmt) => (
                      <Button
                        key={fmt}
                        type="button"
                        variant={fmt === "pdf" ? "primary" : "secondary"}
                        size="sm"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => handleExport(fmt)}
                      >
                        {exportingFormat === fmt ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Export {fmt.toUpperCase()}</span>
                      </Button>
                    ))}
                  </div>
                </section>

                {/* Insufficient Information Notice */}
                {result.insufficient_information && (
                  <section
                    role="status"
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">
                          Limited or insufficient evidence in source PDF for full reporting.
                        </p>
                        <p className="mt-1 text-xs text-amber-900">
                          Review the documented gaps below rather than treating omitted details as
                          complete.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Key Findings */}
                {result.key_findings?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-violet-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Key Findings ({result.key_findings.length})
                      </h3>
                    </div>
                    <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700">
                      {result.key_findings.map((finding, idx) => (
                        <li key={`kf-${idx}`}>{finding}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Structured Sections */}
                {(result.sections || []).map((section) => (
                  <section
                    key={section.section_id}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <h3 className="text-sm font-bold text-slate-900">{section.title}</h3>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                        {section.basis === "INTERPRETATION" ? "Interpretation" : "Evidence"}
                      </span>
                    </div>

                    <p className="mt-3 text-xs leading-relaxed text-slate-700 sm:text-sm">
                      {section.content}
                    </p>

                    {section.items?.length > 0 && (
                      <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/50 px-4">
                        {section.items.map((item, idx) => {
                          const impCls =
                            IMPORTANCE_BADGES[item.importance] || IMPORTANCE_BADGES.MEDIUM;
                          return (
                            <li key={`${section.section_id}-it-${idx}`} className="py-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {item.label}
                                  {item.value ? ` — ${item.value}` : ""}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {item.status && (
                                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                      {item.status}
                                    </span>
                                  )}
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${impCls}`}
                                  >
                                    {item.importance}
                                  </span>
                                </div>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                {item.detail}
                              </p>
                              {item.page_references?.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {item.page_references.map((p) => (
                                    <button
                                      key={`${section.section_id}-it-${idx}-p${p}`}
                                      type="button"
                                      onClick={() => openPagePreview(p, item.detail)}
                                      className="inline-flex items-center gap-1 rounded border border-violet-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-violet-800 hover:border-violet-400"
                                    >
                                      <BookOpen className="h-3 w-3" aria-hidden="true" />
                                      <span>Page {p}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {section.page_references?.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {section.page_references.map((p) => (
                          <button
                            key={`${section.section_id}-p${p}`}
                            type="button"
                            onClick={() => openPagePreview(p, section.content)}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-0.5 text-xs font-semibold text-violet-800 hover:border-violet-400"
                          >
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            <span>Page {p}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                ))}

                {/* Warnings & Limitations */}
                {(result.important_warnings?.length > 0 ||
                  result.limitations?.length > 0) && (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    {result.important_warnings?.length > 0 && (
                      <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
                        <div className="flex items-center gap-2">
                          <AlertTriangle
                            className="h-4 w-4 text-amber-600"
                            aria-hidden="true"
                          />
                          <h3 className="text-sm font-bold text-amber-950">
                            Important Warnings
                          </h3>
                        </div>
                        <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs text-amber-900">
                          {result.important_warnings.map((w, idx) => (
                            <li key={`warn-${idx}`}>{w}</li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {result.limitations?.length > 0 && (
                      <section className="rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex items-center gap-2">
                          <Info className="h-4 w-4 text-slate-500" aria-hidden="true" />
                          <h3 className="text-sm font-bold text-slate-900">
                            Limitations &amp; Review Gaps
                          </h3>
                        </div>
                        <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs text-slate-700">
                          {result.limitations.map((lim, idx) => (
                            <li key={`lim-${idx}`}>{lim}</li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </div>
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
