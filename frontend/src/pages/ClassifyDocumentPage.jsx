import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  Building2,
  Check,
  Copy,
  Download,
  FileText,
  GraduationCap,
  HeartPulse,
  HelpCircle,
  KeyRound,
  Landmark,
  Loader2,
  Scale,
  Settings,
  Shield,
  Sparkles,
  Tags,
  User as UserIcon,
  Wallet,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { classifyPdfDocument, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const CATEGORY_META = {
  FINANCIAL: {
    label: "Financial Documents",
    icon: Wallet,
    badgeCls: "border-emerald-200 bg-emerald-50 text-emerald-800",
    barCls: "bg-emerald-600",
  },
  LEGAL: {
    label: "Legal Documents",
    icon: Scale,
    badgeCls: "border-indigo-200 bg-indigo-50 text-indigo-800",
    barCls: "bg-indigo-600",
  },
  PERSONAL: {
    label: "Personal Documents",
    icon: UserIcon,
    badgeCls: "border-sky-200 bg-sky-50 text-sky-800",
    barCls: "bg-sky-600",
  },
  EDUCATIONAL: {
    label: "Educational Documents",
    icon: GraduationCap,
    badgeCls: "border-blue-200 bg-blue-50 text-blue-800",
    barCls: "bg-blue-600",
  },
  EMPLOYMENT: {
    label: "Employment Documents",
    icon: Briefcase,
    badgeCls: "border-violet-200 bg-violet-50 text-violet-800",
    barCls: "bg-violet-600",
  },
  BUSINESS: {
    label: "Business Documents",
    icon: Building2,
    badgeCls: "border-cyan-200 bg-cyan-50 text-cyan-800",
    barCls: "bg-cyan-600",
  },
  MEDICAL: {
    label: "Medical Documents",
    icon: HeartPulse,
    badgeCls: "border-rose-200 bg-rose-50 text-rose-800",
    barCls: "bg-rose-600",
  },
  GOVERNMENT: {
    label: "Government Documents",
    icon: Landmark,
    badgeCls: "border-amber-200 bg-amber-50 text-amber-800",
    barCls: "bg-amber-600",
  },
  TECHNICAL: {
    label: "Technical Documents",
    icon: Settings,
    badgeCls: "border-slate-300 bg-slate-100 text-slate-800",
    barCls: "bg-slate-700",
  },
  OTHER: {
    label: "Other / Uncategorized",
    icon: HelpCircle,
    badgeCls: "border-slate-300 bg-slate-100 text-slate-700",
    barCls: "bg-slate-500",
  },
};

const CONFIDENCE_BAND_BADGES = {
  high: "bg-emerald-50 text-emerald-700 border-emerald-200",
  medium: "bg-amber-50 text-amber-800 border-amber-200",
  low: "bg-rose-50 text-rose-700 border-rose-200",
};

function formatConfidencePercent(value) {
  const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `${Math.round(Math.min(1, Math.max(0, numeric)) * 100)}%`;
}

function buildClassificationReportText(result) {
  if (!result) return "";
  const catLabel =
    CATEGORY_META[result.primary_category]?.label || result.primary_category;
  const lines = [
    `${result.document_filename} — AI DOCUMENT CLASSIFICATION`,
    `Primary Category: ${catLabel} (${result.primary_category})`,
    `Document Type: ${result.document_type}`,
    ...(result.subcategory ? [`Subcategory: ${result.subcategory}`] : []),
    `Confidence: ${formatConfidencePercent(result.confidence)} (${result.confidence_band})`,
    ...(result.is_mixed_document ? ["Mixed Document: Yes"] : []),
    "",
    `Reason: ${result.classification_reason}`,
  ];

  if (result.key_indicators?.length) {
    lines.push("", "Key Supporting Indicators:");
    result.key_indicators.forEach((ind) => lines.push(`- ${ind}`));
  }

  if (result.alternative_categories?.length) {
    lines.push("", "Alternative / Contributing Categories:");
    result.alternative_categories.forEach((alt) => {
      const sub = alt.subcategory ? ` / ${alt.subcategory}` : "";
      lines.push(
        `- ${alt.category} (${alt.document_type}${sub}) — ${formatConfidencePercent(alt.confidence)}${
          alt.reason ? `: ${alt.reason}` : ""
        }`
      );
    });
  }

  if (result.page_references?.length) {
    lines.push("", "Page References:");
    result.page_references.forEach((ref) => {
      lines.push(
        `- Page ${ref.page_number} (${ref.source_type}): ${ref.note || "Supporting evidence"}`
      );
    });
  }

  return lines.join("\n");
}

export default function ClassifyDocumentPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isClassifying, setIsClassifying] = useState(false);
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
        // Surface failures during user classification attempt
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

  async function handleClassify(event) {
    event.preventDefault();
    if (!selectedDoc || isClassifying || isByokBlocked) return;

    setIsClassifying(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await classifyPdfDocument(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to classify this PDF document.");
    } finally {
      setIsClassifying(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildClassificationReportText(result));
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
    anchor.download = `${stem}_classification.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const primaryMeta =
    CATEGORY_META[result?.primary_category] || CATEGORY_META.OTHER;
  const PrimaryIcon = primaryMeta.icon;
  const confidencePercentNum = result
    ? Math.round(Math.min(1, Math.max(0, Number(result.confidence) || 0)) * 100)
    : 0;
  const bandBadgeCls =
    CONFIDENCE_BAND_BADGES[result?.confidence_band] ||
    CONFIDENCE_BAND_BADGES.medium;

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="AI Document Classification"
        description="Analyze PDF content, headings, and terminology (with automatic OCR for scans) to classify documents across 10 core domains with calibrated confidence and page links."
        icon={<Tags className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for AI Document Classification."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to classify documents using ${aiStatus.llm_model}.`}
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
              onSubmit={handleClassify}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">2. Classify Document</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Inspects document headings, layout, and domain terminology (never filename alone)
                with RapidOCR fallback on scanned pages.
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
                  disabled={!selectedDoc || isByokBlocked || isClassifying}
                >
                  {isClassifying ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Classifying Document...</span>
                    </>
                  ) : (
                    <>
                      <Tags className="h-4 w-4" aria-hidden="true" />
                      <span>Classify Document</span>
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

            {isClassifying && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Analyzing Content &amp; Classifying Document...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Extracting digital text (with automatic OCR for scanned pages), evaluating domain
                  indicators, and verifying supporting page citations.
                </p>
              </section>
            )}

            {!isClassifying && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to classify ${selectedDoc.original_filename}`
                    : "Select a PDF for AI Document Classification"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose any uploaded PDF on the left and click{" "}
                  <strong>Classify Document</strong> to detect its category, type, confidence
                  score, indicators, and page evidence.
                </p>
              </section>
            )}

            {!isClassifying && result && (
              <div className="space-y-5">
                {result.insufficient_information && (
                  <section
                    role="status"
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">
                          Insufficient evidence for a high-confidence category.
                        </p>
                        <p className="mt-1 text-xs text-amber-900">
                          DocuMate AI keeps uncertain documents in{" "}
                          <strong>{result.primary_category}</strong> rather than guessing a specific
                          category from weak or ambiguous text.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Primary Category & Export Card */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${primaryMeta.badgeCls}`}
                        >
                          <PrimaryIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{result.primary_category}</span>
                        </span>
                        {result.is_mixed_document && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-200 bg-fuchsia-50 px-2.5 py-0.5 text-xs font-semibold text-fuchsia-800">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>Mixed Document</span>
                          </span>
                        )}
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.representative_sampling_used && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            Representative Multi-Page Sampling
                          </span>
                        )}
                      </div>

                      <h2 className="mt-3 text-xl font-bold text-slate-900">
                        {result.document_type}
                      </h2>
                      <p className="mt-0.5 text-xs font-medium text-slate-500">
                        {primaryMeta.label}
                        {result.subcategory ? ` · Subcategory: ${result.subcategory}` : ""}
                      </p>
                      <p
                        className="mt-1 truncate text-xs text-slate-400"
                        title={result.document_filename}
                      >
                        Source file: {result.document_filename}
                      </p>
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

                  {/* Confidence Bar */}
                  <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold text-slate-700">
                        Classification Confidence
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${bandBadgeCls}`}
                        >
                          {result.confidence_band} confidence
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {confidencePercentNum}%
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full transition-all ${primaryMeta.barCls}`}
                        style={{ width: `${confidencePercentNum}%` }}
                      />
                    </div>
                  </div>

                  {/* Explanation */}
                  <div className="mt-5">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Classification Explanation
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                      {result.classification_reason}
                    </p>
                  </div>
                </section>

                {/* Supporting Indicators */}
                {result.key_indicators?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-slate-900">
                      Key Supporting Indicators ({result.key_indicators.length})
                    </h3>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {result.key_indicators.map((indicator, idx) => (
                        <span
                          key={`ind-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-800"
                        >
                          <Shield className="h-3 w-3 text-violet-600" aria-hidden="true" />
                          <span>{indicator}</span>
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                {/* Alternative / Contributing Classifications */}
                {result.alternative_categories?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-slate-900">
                      Alternative &amp; Contributing Categories (
                      {result.alternative_categories.length})
                    </h3>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {result.alternative_categories.map((alt, idx) => {
                        const altMeta =
                          CATEGORY_META[alt.category] || CATEGORY_META.OTHER;
                        return (
                          <li
                            key={`alt-${idx}`}
                            className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-1 last:pb-1"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${altMeta.badgeCls}`}
                                >
                                  {alt.category}
                                </span>
                                <span className="text-sm font-bold text-slate-900">
                                  {alt.document_type}
                                </span>
                                {alt.subcategory && (
                                  <span className="text-xs text-slate-500">
                                    · {alt.subcategory}
                                  </span>
                                )}
                              </div>
                              {alt.reason && (
                                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                  {alt.reason}
                                </p>
                              )}
                            </div>
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                              {formatConfidencePercent(alt.confidence)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {/* Source Page References */}
                {result.page_references?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <h3 className="text-sm font-bold text-slate-900">
                      Supporting Page References ({result.page_references.length})
                    </h3>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {result.page_references.map((ref) => (
                        <button
                          key={`ref-${ref.page_number}`}
                          type="button"
                          onClick={() =>
                            setActivePageRef({
                              document_id: result.document_id,
                              document_filename: result.document_filename,
                              page_number: ref.page_number,
                              source_type: ref.source_type,
                              excerpt: ref.note || result.classification_reason,
                            })
                          }
                          className="flex items-start gap-2.5 rounded-xl border border-violet-200 bg-violet-50/40 p-3 text-left transition-colors hover:border-violet-400 hover:bg-violet-50"
                        >
                          <BookOpen
                            className="mt-0.5 h-4 w-4 shrink-0 text-violet-700"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-violet-900">
                                Page {ref.page_number}
                              </span>
                              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                {ref.source_type === "ocr" ? "OCR" : "Digital Text"}
                              </span>
                            </div>
                            {ref.note && (
                              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                {ref.note}
                              </p>
                            )}
                          </div>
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
