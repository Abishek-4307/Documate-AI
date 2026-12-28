import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { downloadDocument } from "../services/api";
import Button from "./Button";
import SafeFormattedText from "./SafeFormattedText";

const REPORT_TYPES = [
  {
    value: "executive_summary",
    label: "Executive Summary",
    defaultTemplate: "executive",
    description: "Concise decision brief highlighting strategic findings and recommendations.",
  },
  {
    value: "comprehensive_research",
    label: "Comprehensive Research",
    defaultTemplate: "comprehensive_research",
    description: "In-depth multi-document synthesis covering findings, evidence, and gaps.",
  },
  {
    value: "comparative_analysis",
    label: "Comparative Analysis",
    defaultTemplate: "comparison",
    description: "Structured comparison of agreements, conflicts, metrics, and differences.",
  },
  {
    value: "technical_report",
    label: "Technical Report",
    defaultTemplate: "technical",
    description: "Architecture, methodology, operational specs, and engineering constraints.",
  },
  {
    value: "business_analysis",
    label: "Business Analysis",
    defaultTemplate: "executive",
    description: "Revenue, cost, operational performance, risks, and market outlook.",
  },
  {
    value: "academic_report",
    label: "Academic Report",
    defaultTemplate: "academic",
    description: "Formal synthesis of literature claims, methodology, limitations, and citations.",
  },
  {
    value: "custom",
    label: "Custom Report",
    defaultTemplate: "comprehensive_research",
    description: "Custom structure shaped strictly around your report instructions.",
  },
];

const TEMPLATE_OPTIONS = [
  { value: "", label: "Automatic (Match Report Type)" },
  { value: "executive", label: "Executive Layout" },
  { value: "comprehensive_research", label: "Comprehensive Research Layout" },
  { value: "comparison", label: "Comparative Layout" },
  { value: "technical", label: "Technical Specification Layout" },
  { value: "academic", label: "Academic Journal Layout" },
];

const FONT_FAMILY_OPTIONS = [
  { value: "liberation_sans", label: "Liberation Sans (Clean Sans-Serif)" },
  { value: "liberation_serif", label: "Liberation Serif (Formal Serif)" },
  { value: "liberation_mono", label: "Liberation Mono (Monospace Technical)" },
  { value: "noto_sans", label: "Noto Sans (Broad Unicode)" },
];

const REPORT_TYPE_LABELS = Object.fromEntries(
  REPORT_TYPES.map((t) => [t.value, t.label])
);

function formatReportDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function ResearchReportPanel({
  sessionDetail,
  reports = [],
  reportsTotal = 0,
  reportsPage = 1,
  reportsTotalPages = 0,
  reportsWarnings = [],
  isLoadingReports = false,
  reportsError = "",
  isByokBlocked = false,
  onGenerateReport,
  onRefreshReports,
  onLoadReportsPage,
  onSelectCitation,
}) {
  const [reportType, setReportType] = useState("comprehensive_research");
  const [templateId, setTemplateId] = useState("");
  const [title, setTitle] = useState("");
  const [audience, setAudience] = useState("");
  const [instructions, setInstructions] = useState("");
  const [detailLevel, setDetailLevel] = useState("standard");
  const [reasoningMode, setReasoningMode] = useState("deep");
  const [pageSize, setPageSize] = useState("a4");
  const [fontFamily, setFontFamily] = useState("liberation_sans");
  const [fontSize, setFontSize] = useState("standard");
  const [outputFilename, setOutputFilename] = useState("");
  const [includeTitlePage, setIncludeTitlePage] = useState(true);
  const [includeTableOfContents, setIncludeTableOfContents] = useState(false);
  const [includeReferences, setIncludeReferences] = useState(true);
  const [allowFontFallback, setAllowFontFallback] = useState(true);
  const [showAdvancedLayout, setShowAdvancedLayout] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [latestGenerated, setLatestGenerated] = useState(null);
  const [downloadingId, setDownloadingId] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [expandedReportIds, setExpandedReportIds] = useState({});

  const selectedTypeMeta =
    REPORT_TYPES.find((r) => r.value === reportType) || REPORT_TYPES[1];

  async function handleSubmit(e) {
    e.preventDefault();
    if (isGenerating || isByokBlocked) return;

    setValidationError("");
    setGenerationError("");
    setDownloadError("");

    const trimmedInstructions = instructions.trim();
    if (trimmedInstructions.length < 3) {
      setValidationError(
        "Enter report instructions of at least 3 characters describing what to synthesize."
      );
      return;
    }

    const payload = {
      report_type: reportType,
      instructions: trimmedInstructions,
      detail_level: detailLevel,
      reasoning_mode: reasoningMode,
      include_title_page: includeTitlePage,
      include_table_of_contents: includeTableOfContents,
      include_references: includeReferences,
      page_size: pageSize,
      font_family: fontFamily,
      allow_font_fallback: allowFontFallback,
      font_size: fontSize,
    };

    if (templateId) payload.template_id = templateId;
    if (title.trim()) payload.title = title.trim();
    if (audience.trim()) payload.audience = audience.trim();
    if (outputFilename.trim()) payload.output_filename = outputFilename.trim();

    setIsGenerating(true);
    try {
      const created = await onGenerateReport?.(payload);
      if (created) {
        setLatestGenerated(created);
      }
    } catch (err) {
      setGenerationError(
        err?.message || "Unable to generate the PDF report right now."
      );
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleDownloadReportPdf(report) {
    if (!report?.document?.id || downloadingId) return;
    setDownloadingId(report.report_id);
    setDownloadError("");
    try {
      await downloadDocument(
        report.document.id,
        report.document.original_filename || "research_report.pdf"
      );
    } catch (err) {
      setDownloadError(
        err?.message || "Unable to download the generated report PDF."
      );
    } finally {
      setDownloadingId("");
    }
  }

  function toggleReportDetails(reportId) {
    setExpandedReportIds((prev) => ({
      ...prev,
      [reportId]: !prev[reportId],
    }));
  }

  const attachedCount = sessionDetail?.documents?.length || 0;

  return (
    <div className="space-y-6">
      {/* Report Generator Configuration Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                <ScrollText className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2 className="text-base font-bold text-slate-900">
                Generate Synthesized Research Report PDF
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Synthesizes evidence across {attachedCount} attached PDF(s) into a formatted, searchable PDF saved automatically to My Documents.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {/* Report Type Cards */}
          <div>
            <label
              htmlFor="research-report-type"
              className="block text-xs font-semibold tracking-wider text-slate-600 uppercase"
            >
              Report Type
            </label>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {REPORT_TYPES.map((item) => {
                const isSelected = reportType === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => setReportType(item.value)}
                    aria-pressed={isSelected}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      isSelected
                        ? "border-violet-600 bg-violet-50/70 ring-1 ring-violet-600"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900">
                      {item.label}
                    </p>
                    <p className="mt-1 text-[11px] leading-snug text-slate-500">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
            <input type="hidden" id="research-report-type" value={reportType} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="report-title-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Report Title (Optional)
              </label>
              <input
                id="report-title-input"
                type="text"
                maxLength={200}
                value={title}
                disabled={isGenerating}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`Auto-generate from ${selectedTypeMeta.label}`}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="report-audience-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Target Audience (Optional)
              </label>
              <input
                id="report-audience-input"
                type="text"
                maxLength={120}
                value={audience}
                disabled={isGenerating}
                onChange={(e) => setAudience(e.target.value)}
                placeholder="e.g., Leadership Team, Personal Review, Engineering"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="report-instructions-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Report Instructions *
              </label>
              <span className="text-[11px] text-slate-400">
                {instructions.length} / 2000 chars
              </span>
            </div>
            <textarea
              id="report-instructions-input"
              rows={3}
              maxLength={2000}
              value={instructions}
              disabled={isGenerating}
              onChange={(e) => {
                setValidationError("");
                setInstructions(e.target.value);
              }}
              placeholder="Describe focus areas, metrics or clauses to emphasize, comparison angles, or desired sections..."
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="report-detail-level"
                className="block text-xs font-semibold text-slate-700"
              >
                Detail Level
              </label>
              <select
                id="report-detail-level"
                value={detailLevel}
                disabled={isGenerating}
                onChange={(e) => setDetailLevel(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="concise">Concise (1–2 pages target)</option>
                <option value="standard">Standard (Balanced depth)</option>
                <option value="comprehensive">Comprehensive (Thorough)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="report-reasoning-mode"
                className="block text-xs font-semibold text-slate-700"
              >
                Synthesis Reasoning Mode
              </label>
              <select
                id="report-reasoning-mode"
                value={reasoningMode}
                disabled={isGenerating}
                onChange={(e) => setReasoningMode(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="deep">Deep Multi-Step Synthesis</option>
                <option value="standard">Standard Synthesis</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="report-output-filename"
                className="block text-xs font-semibold text-slate-700"
              >
                Output Filename (Optional)
              </label>
              <input
                id="report-output-filename"
                type="text"
                maxLength={180}
                value={outputFilename}
                disabled={isGenerating}
                onChange={(e) => setOutputFilename(e.target.value)}
                placeholder="e.g., q4_synthesis_report.pdf"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Toggleable Layout & Typography Controls */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <button
              type="button"
              onClick={() => setShowAdvancedLayout((p) => !p)}
              className="flex w-full items-center justify-between text-xs font-semibold text-slate-700"
            >
              <span>PDF Formatting & Typography Options</span>
              {showAdvancedLayout ? (
                <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
              )}
            </button>

            {showAdvancedLayout && (
              <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label
                      htmlFor="report-template-id"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Visual Template
                    </label>
                    <select
                      id="report-template-id"
                      value={templateId}
                      disabled={isGenerating}
                      onChange={(e) => setTemplateId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      {TEMPLATE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-page-size"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Page Size
                    </label>
                    <select
                      id="report-page-size"
                      value={pageSize}
                      disabled={isGenerating}
                      onChange={(e) => setPageSize(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      <option value="a4">A4</option>
                      <option value="letter">US Letter</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-font-family"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Font Family
                    </label>
                    <select
                      id="report-font-family"
                      value={fontFamily}
                      disabled={isGenerating}
                      onChange={(e) => setFontFamily(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      {FONT_FAMILY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-font-size"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Text Scale
                    </label>
                    <select
                      id="report-font-size"
                      value={fontSize}
                      disabled={isGenerating}
                      onChange={(e) => setFontSize(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      <option value="compact">Compact</option>
                      <option value="standard">Standard</option>
                      <option value="large">Large</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeTitlePage}
                      onChange={(e) => setIncludeTitlePage(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Include Title Page</span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeTableOfContents}
                      onChange={(e) => setIncludeTableOfContents(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Include Table of Contents</span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeReferences}
                      onChange={(e) => setIncludeReferences(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Include References Section</span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={allowFontFallback}
                      onChange={(e) => setAllowFontFallback(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Allow Multilingual Font Fallback</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {(validationError || generationError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{validationError || generationError}</span>
            </div>
          )}

          {isGenerating && (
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
                  Generating Searchable Research PDF Report...
                </p>
                <p className="mt-0.5 text-violet-800">
                  Planning outline, gathering grounded multi-document excerpts, synthesizing structured sections, and rendering Unicode PDF pages. Please avoid duplicate submissions.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isGenerating || isByokBlocked}
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Generating PDF Report...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Generate PDF Report</span>
                </>
              )}
            </Button>
          </div>
        </form>

        {/* Latest Generation Result Callout */}
        {latestGenerated && (
          <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Report Generated: {latestGenerated.report_title}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {REPORT_TYPE_LABELS[latestGenerated.report_type] ||
                      latestGenerated.report_type}{" "}
                    • {latestGenerated.page_count} page(s) •{" "}
                    {latestGenerated.sections_count} section(s) •{" "}
                    {latestGenerated.citations?.length || 0} cited reference(s)
                  </p>
                </div>
              </div>

              {latestGenerated.generated_document_available &&
              latestGenerated.document ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={downloadingId === latestGenerated.report_id}
                  onClick={() => handleDownloadReportPdf(latestGenerated)}
                >
                  {downloadingId === latestGenerated.report_id ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Download Report PDF</span>
                </Button>
              ) : (
                <span className="rounded-lg bg-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700">
                  Generated PDF Unavailable
                </span>
              )}
            </div>

            {latestGenerated.executive_summary && (
              <div className="mt-3 rounded-xl border border-emerald-200/80 bg-white p-3.5">
                <p className="mb-1 text-[11px] font-semibold text-slate-500 uppercase">
                  Executive Summary
                </p>
                <SafeFormattedText text={latestGenerated.executive_summary} />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Dedicated Generated Report History */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Generated Report History ({reportsTotal})
            </h2>
            <p className="text-xs text-slate-500">
              Saved PDF reports generated for this research session—kept separate from your Q&A conversation thread.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRefreshReports}
            disabled={isLoadingReports}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingReports ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        </div>

        {(downloadError || reportsError) && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{downloadError || reportsError}</span>
          </div>
        )}

        {reportsWarnings.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {reportsWarnings.map((w, idx) => (
              <div
                key={`rw-${idx}`}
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

        <div className="mt-4">
          {isLoadingReports && reports.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              <span>Loading generated reports...</span>
            </div>
          ) : reports.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center">
              <FileSpreadsheet
                className="mx-auto h-8 w-8 text-slate-400"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-semibold text-slate-700">
                No PDF reports generated in this session yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Use the configuration form above to synthesize your attached PDFs into a structured report PDF.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {reports.map((rep) => {
                const isExpanded = Boolean(expandedReportIds[rep.report_id]);
                const canDownload =
                  rep.generated_document_available && Boolean(rep.document?.id);

                return (
                  <li
                    key={rep.report_id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-4"
                  >
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800">
                            {REPORT_TYPE_LABELS[rep.report_type] ||
                              rep.report_type}
                          </span>
                          <span className="text-xs text-slate-500">
                            {rep.page_count} page(s) • {rep.sections_count}{" "}
                            section(s)
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatReportDate(rep.created_at)}
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-bold text-slate-900">
                          {rep.report_title}
                        </h3>
                        {rep.document?.original_filename && (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{rep.document.original_filename}</span>
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleReportDetails(rep.report_id)}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {isExpanded ? "Hide Details" : "Inspect Summary & Citations"}
                        </button>

                        {canDownload ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={downloadingId === rep.report_id}
                            onClick={() => handleDownloadReportPdf(rep)}
                          >
                            {downloadingId === rep.report_id ? (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Download PDF</span>
                          </Button>
                        ) : (
                          <span className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-600">
                            PDF Deleted / Unavailable
                          </span>
                        )}
                      </div>
                    </div>

                    {Array.isArray(rep.warnings) && rep.warnings.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {rep.warnings.map((w, i) => (
                          <p
                            key={`${rep.report_id}-w-${i}`}
                            className="text-[11px] text-amber-800"
                          >
                            Note: {w}
                          </p>
                        ))}
                      </div>
                    )}

                    {isExpanded && (
                      <div className="mt-3 space-y-3 border-t border-slate-200 pt-3">
                        {rep.executive_summary && (
                          <div className="rounded-xl border border-slate-200 bg-white p-3">
                            <p className="mb-1 text-[11px] font-semibold text-slate-500 uppercase">
                              Executive Summary
                            </p>
                            <SafeFormattedText text={rep.executive_summary} />
                          </div>
                        )}

                        {Array.isArray(rep.citations) && rep.citations.length > 0 && (
                          <div>
                            <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-500 uppercase">
                              <BookOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                              <span>
                                Grounded Citations ({rep.citations.length})
                              </span>
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {rep.citations.map((cit) => {
                                const canPreview =
                                  cit.document_available !== false &&
                                  cit.preview_available !== false;
                                return (
                                  <button
                                    key={`${rep.report_id}-cit-${cit.citation_number}`}
                                    type="button"
                                    disabled={!canPreview}
                                    onClick={() =>
                                      canPreview && onSelectCitation?.(cit)
                                    }
                                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                                      canPreview
                                        ? "border-slate-200 bg-white text-slate-800 hover:border-blue-400 hover:bg-blue-50/40"
                                        : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500"
                                    }`}
                                  >
                                    <span className="font-bold text-violet-700">
                                      [{cit.citation_number}]
                                    </span>
                                    <span className="max-w-[180px] truncate">
                                      {cit.document_filename}
                                    </span>
                                    <span className="text-slate-500">
                                      • p.{cit.page_number}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {reportsTotalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
              <span>
                Page {reportsPage} of {reportsTotalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={reportsPage <= 1}
                  onClick={() => onLoadReportsPage?.(reportsPage - 1)}
                  className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={reportsPage >= reportsTotalPages}
                  onClick={() => onLoadReportsPage?.(reportsPage + 1)}
                  className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
