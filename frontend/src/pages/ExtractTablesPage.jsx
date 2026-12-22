import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Loader2,
  Sparkles,
  Table as TableIcon,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { extractPdfTables, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const METHOD_BADGES = {
  native_pdf: {
    label: "Native PDF",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  ocr: {
    label: "OCR",
    cls: "bg-violet-50 text-violet-700 border-violet-200",
  },
  ai_assisted: {
    label: "AI-Assisted",
    cls: "bg-blue-50 text-blue-700 border-blue-200",
  },
};

const CONFIDENCE_STYLES = {
  high: "bg-emerald-50 text-emerald-700 border-emerald-200",
  medium: "bg-amber-50 text-amber-800 border-amber-200",
  low: "bg-rose-50 text-rose-700 border-rose-200",
};

export function escapeCsvCell(value) {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTableCsv(table) {
  const lines = [];
  if (Array.isArray(table?.headers) && table.headers.length > 0) {
    lines.push(table.headers.map(escapeCsvCell).join(","));
  }
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  rows.forEach((row) => {
    const cells = Array.isArray(row?.cells) ? row.cells : [];
    lines.push(cells.map(escapeCsvCell).join(","));
  });
  return lines.join("\r\n");
}

function buildReadableTableText(table) {
  const heading = table.title
    ? `${table.title} (${table.table_id})`
    : table.table_id;
  const pages = table.page_numbers?.length
    ? ` [Pages: ${table.page_numbers.join(", ")}]`
    : "";
  const lines = [`${heading}${pages}`];
  if (Array.isArray(table.headers) && table.headers.length > 0) {
    lines.push(table.headers.join("\t"));
  }
  (table.rows || []).forEach((row) => {
    lines.push((row.cells || []).join("\t"));
  });
  return lines.join("\n");
}

function buildReadableAllTablesText(result) {
  if (!result?.tables?.length) return "";
  const header = `${result.document_filename} — EXTRACTED TABLES (${result.total_tables})`;
  return [header, "", ...result.tables.map(buildReadableTableText)].join("\n\n");
}

export default function ExtractTablesPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedTableId, setCopiedTableId] = useState(null);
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
        // Surface failure on user action if status check is unreachable
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const isByokMissing = Boolean(aiStatus && !aiStatus.ai_configured);

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setCopiedAll(false);
    setCopiedTableId(null);
  }

  async function handleExtract(event) {
    event.preventDefault();
    if (!selectedDoc || isExtracting) return;

    setIsExtracting(true);
    setError("");
    setResult(null);
    setCopiedAll(false);
    setCopiedTableId(null);

    try {
      const response = await extractPdfTables(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to extract tables from this PDF.");
    } finally {
      setIsExtracting(false);
    }
  }

  async function handleCopyAll() {
    if (!result?.tables?.length) return;
    try {
      await navigator.clipboard.writeText(buildReadableAllTablesText(result));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  async function handleCopyTable(table) {
    try {
      await navigator.clipboard.writeText(buildReadableTableText(table));
      setCopiedTableId(table.table_id);
      setTimeout(() => {
        setCopiedTableId((prev) => (prev === table.table_id ? null : prev));
      }, 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  function handleDownloadCsv(table) {
    if (!result) return;
    const csv = buildTableCsv(table);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const stem = (result.document_filename || "document").replace(/\.pdf$/i, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${stem}_${table.table_id}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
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
    anchor.download = `${stem}_tables.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Table & Data Extraction"
        description="Extract structured tables from digital grids, borderless layouts, and scanned PDFs—with multi-page continuation merging, CSV export, JSON export, and page previews."
        icon={<TableIcon className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {isByokMissing && (
          <div
            role="status"
            className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">
                  {!aiStatus.encryption_configured
                    ? "Server encryption key is not configured for AI-assisted table parsing."
                    : "Your OpenAI API key is not configured for scanned or borderless tables."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "Crisp digital PDF grid tables still extract directly, while scanned OCR or borderless tables require server AI_ENCRYPTION_KEY configuration."
                    : `Crisp digital grid tables still extract directly without AI. Add your OpenAI API key in AI Settings to extract scanned OCR tables or borderless layouts with ${aiStatus.llm_model}.`}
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
              <h2 className="text-sm font-bold text-slate-900">2. Extract Structured Tables</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Uses exact PyMuPDF grid extraction first for crisp digital tables, with OCR and
                BYOK AI structuring for scanned or borderless tables.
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
                  disabled={!selectedDoc || isExtracting}
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Extracting Tables...</span>
                    </>
                  ) : (
                    <>
                      <TableIcon className="h-4 w-4" aria-hidden="true" />
                      <span>Extract Tables</span>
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
                  Detecting &amp; Structuring Tables...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Running deterministic grid extraction on digital pages, OCR on scanned pages,
                  and merging consecutive multi-page tables.
                </p>
              </section>
            )}

            {!isExtracting && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileSpreadsheet className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to extract tables from ${selectedDoc.original_filename}`
                    : "Select a PDF for Table Extraction"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose any uploaded PDF on the left and click <strong>Extract Tables</strong> to
                  preview structured rows and export clean CSV or JSON files.
                </p>
              </section>
            )}

            {!isExtracting && result && (
              <div className="space-y-5">
                {/* Summary & Batch Export Header */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                          {result.total_tables}{" "}
                          {result.total_tables === 1 ? "Table Found" : "Tables Found"}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.ai_assisted ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>Hybrid AI-Assisted</span>
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            Deterministic PDF Grids
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 truncate text-lg font-bold text-slate-900">
                        {result.document_filename}
                      </h2>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={result.total_tables === 0}
                        onClick={handleCopyAll}
                      >
                        {copiedAll ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied All</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy All Tables</span>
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

                {/* Truncation / Warnings Banner */}
                {(result.truncated || (result.warnings && result.warnings.length > 0)) && (
                  <section
                    role="status"
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div className="space-y-1">
                        <p className="font-semibold">Partial Extraction Notice</p>
                        {(result.warnings || []).map((warning, idx) => (
                          <p key={`warn-${idx}`} className="text-xs text-amber-900">
                            {warning}
                          </p>
                        ))}
                      </div>
                    </div>
                  </section>
                )}

                {/* Empty Results Notice */}
                {result.total_tables === 0 && (
                  <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
                    <div className="flex items-start gap-2.5">
                      <FileText className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">No tables were detected in this PDF.</p>
                        <p className="mt-1 text-xs text-amber-800">
                          DocuMate AI returns an empty table list rather than inventing synthetic
                          rows or columns.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Extracted Tables */}
                {(result.tables || []).map((table, idx) => {
                  const isCopied = copiedTableId === table.table_id;
                  const confidenceCls =
                    CONFIDENCE_STYLES[table.confidence] || CONFIDENCE_STYLES.medium;
                  const methodKey =
                    table.extraction_method ||
                    (table.extraction_source === "ocr" ? "ocr" : "native_pdf");
                  const methodBadge =
                    METHOD_BADGES[methodKey] || METHOD_BADGES.native_pdf;
                  return (
                    <section
                      key={table.table_id || `table-${idx}`}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              {table.table_id}
                            </span>
                            <h3 className="text-sm font-bold text-slate-900">
                              {table.title || `Extracted Table ${idx + 1}`}
                            </h3>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                              {table.row_count} rows × {table.column_count} cols
                            </span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 font-semibold ${methodBadge.cls}`}
                            >
                              {methodBadge.label}
                            </span>
                            {(table.merged_across_pages ||
                              (table.page_numbers && table.page_numbers.length > 1)) && (
                              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700">
                                Merged Across Pages
                              </span>
                            )}
                            <span
                              className={`rounded-full border px-2.5 py-0.5 font-semibold capitalize ${confidenceCls}`}
                            >
                              {table.confidence} confidence
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleCopyTable(table)}
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Copy Table</span>
                              </>
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => handleDownloadCsv(table)}
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download CSV</span>
                          </Button>
                        </div>
                      </div>

                      {table.page_numbers?.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {table.page_numbers.map((pageNum) => (
                            <button
                              key={`${table.table_id}-p${pageNum}`}
                              type="button"
                              onClick={() =>
                                setActivePageRef({
                                  document_id: result.document_id,
                                  document_filename: result.document_filename,
                                  page_number: pageNum,
                                  source_type:
                                    table.extraction_source === "ocr"
                                      ? "ocr"
                                      : "digital_text",
                                  excerpt:
                                    table.title ||
                                    (table.headers || []).join(" | ") ||
                                    table.table_id,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-0.5 text-xs font-semibold text-violet-800 transition-colors hover:border-violet-400 hover:bg-violet-100/70"
                            >
                              <BookOpen className="h-3 w-3" aria-hidden="true" />
                              <span>Page {pageNum}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div
                        data-testid={`table-scroll-${table.table_id}`}
                        className="mt-4 overflow-x-auto rounded-xl border border-slate-200"
                      >
                        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                          {Array.isArray(table.headers) && table.headers.length > 0 && (
                            <thead className="bg-slate-50">
                              <tr>
                                {table.headers.map((header, hIdx) => (
                                  <th
                                    key={`${table.table_id}-h-${hIdx}`}
                                    scope="col"
                                    className="whitespace-nowrap px-3.5 py-2.5 font-semibold text-slate-800"
                                  >
                                    {header || `Column ${hIdx + 1}`}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                          )}
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {(table.rows || []).map((row, rIdx) => (
                              <tr
                                key={`${table.table_id}-r-${row.row_index ?? rIdx}`}
                                className="hover:bg-slate-50/70"
                              >
                                {(row.cells || []).map((cell, cIdx) => (
                                  <td
                                    key={`${table.table_id}-r-${rIdx}-c-${cIdx}`}
                                    className="whitespace-nowrap px-3.5 py-2 text-slate-700"
                                  >
                                    {cell === "" ? (
                                      <span className="text-slate-300">—</span>
                                    ) : (
                                      cell
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  );
                })}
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
