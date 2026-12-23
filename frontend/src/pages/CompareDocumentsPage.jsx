import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileDiff,
  FileMinus2,
  FilePlus2,
  GitCompareArrows,
  KeyRound,
  Link2,
  Loader2,
  Sparkles,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { comparePdfDocuments, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const CATEGORY_GROUPS = [
  { key: "FINANCIAL", label: "Financial Differences" },
  { key: "DATE_DEADLINE", label: "Date & Deadline Differences" },
  { key: "CONTENT", label: "Content Differences" },
  { key: "ENTITY", label: "Entity Differences" },
  { key: "STRUCTURAL", label: "Structural Differences" },
  { key: "OTHER", label: "Other Differences" },
];

const CHANGE_TYPE_BADGES = {
  ADDED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REMOVED: "border-rose-200 bg-rose-50 text-rose-800",
  MODIFIED: "border-amber-200 bg-amber-50 text-amber-800",
  CONFLICTING: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
  UNCHANGED: "border-slate-200 bg-slate-100 text-slate-700",
};

const IMPORTANCE_BADGES = {
  HIGH: "border-rose-200 bg-rose-50 text-rose-800",
  MEDIUM: "border-amber-200 bg-amber-50 text-amber-800",
  LOW: "border-slate-200 bg-slate-100 text-slate-700",
};

function buildReadableComparisonReport(result) {
  if (!result) return "";
  const lines = [
    `AI DOCUMENT COMPARISON REPORT`,
    `Document A: ${result.document_a?.filename} (${result.document_a?.total_pages} pages)`,
    `Document B: ${result.document_b?.filename} (${result.document_b?.total_pages} pages)`,
    `Related Documents: ${result.documents_related ? "Yes" : "No / Distinct Topics"}`,
    ...(result.representative_sampling_used
      ? ["Note: Representative sampling was used due to document length."]
      : []),
    "",
    "SUMMARY:",
    result.comparison_summary,
  ];

  if (result.important_changes?.length > 0) {
    lines.push("", "IMPORTANT CHANGES:");
    result.important_changes.forEach((item) => lines.push(`- ${item}`));
  }

  if (result.similarities?.length > 0) {
    lines.push("", "SIMILARITIES:");
    result.similarities.forEach((item) => lines.push(`- ${item}`));
  }

  if (result.differences?.length > 0) {
    lines.push("", `DIFFERENCES (${result.differences.length}):`);
    result.differences.forEach((diff) => {
      lines.push(
        `- [${diff.id} | ${diff.category} | ${diff.change_type} | ${diff.importance}] ${diff.title}: ${diff.description}`
      );
      if (diff.document_a_value || diff.document_b_value) {
        lines.push(
          `  Document A: ${diff.document_a_value || "—"} | Document B: ${
            diff.document_b_value || "—"
          }`
        );
      }
    });
  }

  if (result.added_sections?.length > 0) {
    lines.push("", "ADDED SECTIONS (IN DOCUMENT B):");
    result.added_sections.forEach((sec) =>
      lines.push(`- ${sec.title}: ${sec.description}`)
    );
  }

  if (result.removed_sections?.length > 0) {
    lines.push("", "REMOVED SECTIONS (MISSING FROM DOCUMENT B):");
    result.removed_sections.forEach((sec) =>
      lines.push(`- ${sec.title}: ${sec.description}`)
    );
  }

  return lines.join("\n");
}

export default function CompareDocumentsPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [docA, setDocA] = useState(null);
  const [docB, setDocB] = useState(null);
  const [isComparing, setIsComparing] = useState(false);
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
  const hasSameSelection = Boolean(docA && docB && docA.id === docB.id);

  function handleSelectDocA(doc) {
    if (docB && doc.id === docB.id) {
      setError(
        "Document A and Document B must be two different PDFs. Choose a different document."
      );
      return;
    }
    setDocA(doc);
    setError("");
    setResult(null);
    setCopied(false);
  }

  function handleSelectDocB(doc) {
    if (docA && doc.id === docA.id) {
      setError(
        "Document A and Document B must be two different PDFs. Choose a different document."
      );
      return;
    }
    setDocB(doc);
    setError("");
    setResult(null);
    setCopied(false);
  }

  async function handleCompare(event) {
    event.preventDefault();
    if (!docA || !docB || hasSameSelection || isComparing || isByokBlocked) return;

    setIsComparing(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await comparePdfDocuments(docA.id, docB.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to compare the selected PDF documents.");
    } finally {
      setIsComparing(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableComparisonReport(result));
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
    const stemA = (result.document_a?.filename || "document_a").replace(
      /\.pdf$/i,
      ""
    );
    const stemB = (result.document_b?.filename || "document_b").replace(
      /\.pdf$/i,
      ""
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${stemA}_vs_${stemB}_comparison.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function openDocPagePreview(docMeta, pageNum, excerpt) {
    if (!docMeta) return;
    setActivePageRef({
      document_id: docMeta.document_id,
      document_filename: docMeta.filename,
      page_number: pageNum,
      source_type:
        docMeta.ocr_pages_count > 0 && docMeta.digital_pages_count === 0
          ? "ocr"
          : "digital_text",
      excerpt,
    });
  }

  const groupedDifferences = useMemo(() => {
    if (!result?.differences?.length) return [];
    return CATEGORY_GROUPS.map((grp) => ({
      ...grp,
      items: result.differences.filter((d) => d.category === grp.key),
    })).filter((grp) => grp.items.length > 0);
  }, [result]);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="AI Document Comparison"
        description="Compare any two PDFs side by side for semantic, financial, date, entity, and structural differences—with OCR support and page links for both documents."
        icon={<GitCompareArrows className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for AI Document Comparison."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to compare PDFs using ${aiStatus.llm_model}.`}
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm" className="shrink-0">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Configure OpenAI API Key</span>
            </Button>
          </div>
        )}

        {/* Dual Document Selection Bar */}
        <form onSubmit={handleCompare} className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section
              aria-label="Document A Selector"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-blue-600 px-2 py-0.5 text-xs font-bold text-white">
                    Document A
                  </span>
                  <h2 className="text-sm font-bold text-slate-900">First PDF</h2>
                </div>
                {docA && (
                  <span className="truncate text-xs font-medium text-blue-700" title={docA.original_filename}>
                    {docA.original_filename} · {docA.page_count}p
                  </span>
                )}
              </div>
              <DocumentSelector
                multiple={false}
                selectedIds={docA ? [docA.id] : []}
                onSelectSingle={handleSelectDocA}
              />
            </section>

            <section
              aria-label="Document B Selector"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-violet-600 px-2 py-0.5 text-xs font-bold text-white">
                    Document B
                  </span>
                  <h2 className="text-sm font-bold text-slate-900">Second PDF</h2>
                </div>
                {docB && (
                  <span className="truncate text-xs font-medium text-violet-700" title={docB.original_filename}>
                    {docB.original_filename} · {docB.page_count}p
                  </span>
                )}
              </div>
              <DocumentSelector
                multiple={false}
                selectedIds={docB ? [docB.id] : []}
                onSelectSingle={handleSelectDocB}
              />
            </section>
          </div>

          <section className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 text-xs text-slate-600">
              {docA && docB ? (
                <p className="truncate">
                  Comparing <strong className="text-slate-900">{docA.original_filename}</strong> (
                  {formatFileSize(docA.file_size)}) vs{" "}
                  <strong className="text-slate-900">{docB.original_filename}</strong> (
                  {formatFileSize(docB.file_size)})
                </p>
              ) : (
                <p>
                  Select two distinct PDFs above (Document A and Document B) to run deterministic +
                  semantic comparison.
                </p>
              )}
            </div>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!docA || !docB || hasSameSelection || isByokBlocked || isComparing}
              className="shrink-0"
            >
              {isComparing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Comparing Documents...</span>
                </>
              ) : (
                <>
                  <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
                  <span>Compare Documents</span>
                </>
              )}
            </Button>
          </section>
        </form>

        {/* Results / Feedback Area */}
        <div className="mt-6 space-y-6">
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

          {isComparing && (
            <section className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
              <Loader2 className="h-10 w-10 animate-spin text-violet-600" aria-hidden="true" />
              <h3 className="mt-4 text-base font-bold text-slate-900">
                Comparing Document A &amp; Document B...
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Extracting digital and OCR text from both PDFs, running verbatim diff checks, and
                analyzing semantic, financial, date, entity, and section changes.
              </p>
            </section>
          )}

          {!isComparing && !result && !error && (
            <section className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                <FileDiff className="h-7 w-7" aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-lg font-bold text-slate-900">
                Select Two PDFs to Compare
              </h3>
              <p className="mt-2 max-w-md text-sm text-slate-600">
                Compare contracts, invoices, proposals, or scanned reports side by side with page
                links for both documents.
              </p>
            </section>
          )}

          {!isComparing && result && (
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
                        Insufficient reliable content to complete a full difference comparison.
                      </p>
                      <p className="mt-1 text-xs text-amber-900">
                        DocuMate AI refuses to invent additions or removals when text is missing or
                        too sparse.
                      </p>
                    </div>
                  </div>
                </section>
              )}

              {/* Summary & Export Header */}
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          result.documents_related
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        <Link2 className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {result.documents_related
                            ? "Related Documents"
                            : "Unrelated / Distinct Topics"}
                        </span>
                      </span>
                      <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                        {result.differences?.length || 0} Differences
                      </span>
                      {result.representative_sampling_used && (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          Representative Sampling Used
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                      <div className="rounded-lg border border-blue-100 bg-blue-50/40 px-3 py-2">
                        <span className="font-bold text-blue-700">Document A:</span>{" "}
                        <span className="font-semibold text-slate-900">
                          {result.document_a.filename}
                        </span>{" "}
                        <span className="text-slate-500">
                          ({result.document_a.total_pages}p · {result.document_a.digital_pages_count}{" "}
                          digital, {result.document_a.ocr_pages_count} OCR)
                        </span>
                      </div>
                      <div className="rounded-lg border border-violet-100 bg-violet-50/40 px-3 py-2">
                        <span className="font-bold text-violet-700">Document B:</span>{" "}
                        <span className="font-semibold text-slate-900">
                          {result.document_b.filename}
                        </span>{" "}
                        <span className="text-slate-500">
                          ({result.document_b.total_pages}p · {result.document_b.digital_pages_count}{" "}
                          digital, {result.document_b.ocr_pages_count} OCR)
                        </span>
                      </div>
                    </div>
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

                <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Overall Comparison Summary
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-800">
                    {result.comparison_summary}
                  </p>
                </div>
              </section>

              {/* Important Changes Highlight */}
              {result.important_changes?.length > 0 && (
                <section className="rounded-2xl border border-rose-200 bg-rose-50/40 p-5 shadow-2xs">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-rose-600" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Important Changes ({result.important_changes.length})
                    </h3>
                  </div>
                  <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-800">
                    {result.important_changes.map((chg, idx) => (
                      <li key={`imp-${idx}`}>{chg}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Similarities */}
              {result.similarities?.length > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Key Similarities ({result.similarities.length})
                    </h3>
                  </div>
                  <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700">
                    {result.similarities.map((sim, idx) => (
                      <li key={`sim-${idx}`}>{sim}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Grouped Side-by-Side Differences */}
              {groupedDifferences.map((group) => (
                <section
                  key={group.key}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-sm font-bold text-slate-900">{group.label}</h3>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {group.items.length}
                    </span>
                  </div>

                  <ul className="mt-3 divide-y divide-slate-100">
                    {group.items.map((diff) => {
                      const chgCls =
                        CHANGE_TYPE_BADGES[diff.change_type] || CHANGE_TYPE_BADGES.MODIFIED;
                      const impCls =
                        IMPORTANCE_BADGES[diff.importance] || IMPORTANCE_BADGES.MEDIUM;
                      return (
                        <li key={diff.id} className="py-4 first:pt-1 last:pb-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                                {diff.id}
                              </span>
                              <h4 className="text-sm font-bold text-slate-900">{diff.title}</h4>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${chgCls}`}
                              >
                                {diff.change_type}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${impCls}`}
                              >
                                {diff.importance}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                {diff.basis === "INTERPRETATION" ? "Interpretation" : "Evidence"}
                              </span>
                            </div>
                          </div>

                          <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                            {diff.description}
                          </p>

                          {(diff.document_a_value || diff.document_b_value) && (
                            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div className="rounded-xl border border-blue-100 bg-blue-50/30 p-3">
                                <p className="text-[11px] font-bold uppercase text-blue-700">
                                  Document A Value
                                </p>
                                <p className="mt-1 text-xs font-medium text-slate-800">
                                  {diff.document_a_value || "Not present"}
                                </p>
                              </div>
                              <div className="rounded-xl border border-violet-100 bg-violet-50/30 p-3">
                                <p className="text-[11px] font-bold uppercase text-violet-700">
                                  Document B Value
                                </p>
                                <p className="mt-1 text-xs font-medium text-slate-800">
                                  {diff.document_b_value || "Not present"}
                                </p>
                              </div>
                            </div>
                          )}

                          {(diff.document_a_page_references?.length > 0 ||
                            diff.document_b_page_references?.length > 0) && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {diff.document_a_page_references?.map((p) => (
                                <button
                                  key={`${diff.id}-a-p${p}`}
                                  type="button"
                                  onClick={() =>
                                    openDocPagePreview(
                                      result.document_a,
                                      p,
                                      diff.document_a_value || diff.description
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/60 px-2.5 py-0.5 text-xs font-semibold text-blue-800 hover:border-blue-400"
                                >
                                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                                  <span>Doc A · Page {p}</span>
                                </button>
                              ))}
                              {diff.document_b_page_references?.map((p) => (
                                <button
                                  key={`${diff.id}-b-p${p}`}
                                  type="button"
                                  onClick={() =>
                                    openDocPagePreview(
                                      result.document_b,
                                      p,
                                      diff.document_b_value || diff.description
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/60 px-2.5 py-0.5 text-xs font-semibold text-violet-800 hover:border-violet-400"
                                >
                                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                                  <span>Doc B · Page {p}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              {/* Added & Removed Sections */}
              {(result.added_sections?.length > 0 || result.removed_sections?.length > 0) && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  {result.added_sections?.length > 0 && (
                    <section className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-2xs">
                      <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                        <FilePlus2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Added Sections in Document B ({result.added_sections.length})
                        </h3>
                      </div>
                      <ul className="mt-3 space-y-3">
                        {result.added_sections.map((sec, idx) => (
                          <li key={`add-${idx}`} className="text-xs">
                            <p className="font-bold text-slate-900">{sec.title}</p>
                            <p className="mt-0.5 text-slate-600">{sec.description}</p>
                            {sec.page_references?.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {sec.page_references.map((p) => (
                                  <button
                                    key={`add-${idx}-p${p}`}
                                    type="button"
                                    onClick={() =>
                                      openDocPagePreview(result.document_b, p, sec.title)
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800"
                                  >
                                    <BookOpen className="h-3 w-3" />
                                    <span>Doc B · Page {p}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {result.removed_sections?.length > 0 && (
                    <section className="rounded-2xl border border-rose-200 bg-white p-5 shadow-2xs">
                      <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                        <FileMinus2 className="h-4 w-4 text-rose-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Removed Sections from Document A ({result.removed_sections.length})
                        </h3>
                      </div>
                      <ul className="mt-3 space-y-3">
                        {result.removed_sections.map((sec, idx) => (
                          <li key={`rem-${idx}`} className="text-xs">
                            <p className="font-bold text-slate-900">{sec.title}</p>
                            <p className="mt-0.5 text-slate-600">{sec.description}</p>
                            {sec.page_references?.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {sec.page_references.map((p) => (
                                  <button
                                    key={`rem-${idx}-p${p}`}
                                    type="button"
                                    onClick={() =>
                                      openDocPagePreview(result.document_a, p, sec.title)
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800"
                                  >
                                    <BookOpen className="h-3 w-3" />
                                    <span>Doc A · Page {p}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <CitedPagePreviewModal
        citation={activePageRef}
        onClose={() => setActivePageRef(null)}
      />
    </div>
  );
}
