import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  BrainCircuit,
  Building2,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileText,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Tag,
  User as UserIcon,
  Wallet,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { getAiChatStatus, recognizePdfEntities } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const ENTITY_CATEGORY_META = [
  { id: "PERSON", label: "Person", icon: UserIcon, badgeCls: "bg-blue-50 text-blue-700 border-blue-200" },
  { id: "ORGANIZATION", label: "Organization", icon: Building2, badgeCls: "bg-violet-50 text-violet-700 border-violet-200" },
  { id: "LOCATION", label: "Location", icon: MapPin, badgeCls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { id: "DATE_TIME", label: "Date & Time", icon: CalendarClock, badgeCls: "bg-amber-50 text-amber-800 border-amber-200" },
  { id: "FINANCIAL", label: "Financial", icon: Wallet, badgeCls: "bg-cyan-50 text-cyan-800 border-cyan-200" },
  { id: "CONTACT", label: "Contact", icon: Mail, badgeCls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  { id: "IDENTIFIER", label: "Identifiers", icon: Hash, badgeCls: "bg-slate-100 text-slate-800 border-slate-300" },
  { id: "OTHER", label: "Other Entities", icon: Tag, badgeCls: "bg-rose-50 text-rose-700 border-rose-200" },
];

const SOURCE_LABELS = {
  digital_text: "Digital Text",
  ocr: "OCR Extracted",
  mixed: "Digital + OCR",
};

function buildReadableEntitiesText(result) {
  if (!result) return "";
  const lines = [
    `${result.document_filename} — NAMED ENTITY RECOGNITION (${result.total_entities} entities)`,
  ];

  ENTITY_CATEGORY_META.forEach((cat) => {
    const items = (result.entities || []).filter((e) => e.entity_type === cat.id);
    if (items.length > 0) {
      lines.push("", `${cat.label} (${items.length}):`);
      items.forEach((ent) => {
        const normPart =
          ent.normalized_value && ent.normalized_value !== ent.entity_text
            ? ` (Normalized: ${ent.normalized_value})`
            : "";
        const pagesPart = ent.page_numbers?.length
          ? ` [Pages: ${ent.page_numbers.join(", ")}]`
          : "";
        lines.push(`- ${ent.entity_text}${normPart} [${ent.certainty}]${pagesPart}`);
      });
    }
  });

  return lines.join("\n");
}

export default function RecognizeEntitiesPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState("ALL");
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
        // Surface failure on user action if status check is unreachable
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
    setSelectedCategory("ALL");
    setCopied(false);
  }

  async function handleRecognize(event) {
    event.preventDefault();
    if (!selectedDoc || isRecognizing || isByokBlocked) return;

    setIsRecognizing(true);
    setError("");
    setResult(null);
    setSelectedCategory("ALL");
    setCopied(false);

    try {
      const response = await recognizePdfEntities(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to recognize named entities in this PDF.");
    } finally {
      setIsRecognizing(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableEntitiesText(result));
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
    const stem = (result.document_filename || "entities").replace(/\.pdf$/i, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${stem}_entities.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const groupedCategories = useMemo(() => {
    if (!result?.entities) return [];
    return ENTITY_CATEGORY_META.filter(
      (cat) => selectedCategory === "ALL" || selectedCategory === cat.id
    )
      .map((cat) => ({
        ...cat,
        items: result.entities.filter((ent) => ent.entity_type === cat.id),
      }))
      .filter((group) => group.items.length > 0);
  }, [result, selectedCategory]);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Named Entity Recognition"
        description="Identify, categorize, and inspect people, organizations, locations, dates, financial values, contacts, and reference IDs grounded with PDF page links."
        icon={<BrainCircuit className="h-6 w-6" aria-hidden="true" />}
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
                    : "Your OpenAI API key is required for Named Entity Recognition."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to recognize entities using ${aiStatus.llm_model}.`}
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
              onSubmit={handleRecognize}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">
                2. Detect & Categorize Entities
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Scans your PDF across 8 entity categories—preserving exact wording, context,
                certainty, and multi-page occurrences.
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
                  disabled={!selectedDoc || isByokBlocked || isRecognizing}
                >
                  {isRecognizing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Recognizing Entities...</span>
                    </>
                  ) : (
                    <>
                      <BrainCircuit className="h-4 w-4" aria-hidden="true" />
                      <span>Recognize Entities</span>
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

            {isRecognizing && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Recognizing & Categorizing Entities...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Extracting digital text (with automatic OCR for scanned pages), deduplicating
                  repeats, and mapping page links.
                </p>
              </section>
            )}

            {!isRecognizing && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to scan ${selectedDoc.original_filename}`
                    : "Select a PDF for Named Entity Recognition"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Choose any uploaded PDF on the left and click <strong>Recognize Entities</strong>{" "}
                  to see categorized people, organizations, locations, dates, financials, contacts,
                  and identifiers.
                </p>
              </section>
            )}

            {!isRecognizing && result && (
              <div className="space-y-5">
                {/* Summary & Export Header */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                          {result.total_entities} Entities Found
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.map_reduce_used && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            Multi-Batch Deduplication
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
                        disabled={result.total_entities === 0}
                        onClick={handleCopy}
                      >
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Entities</span>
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

                  {/* Category Counts Filter Bar */}
                  <div
                    role="tablist"
                    aria-label="Filter entities by category"
                    className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedCategory === "ALL"}
                      onClick={() => setSelectedCategory("ALL")}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        selectedCategory === "ALL"
                          ? "bg-blue-600 text-white shadow-xs"
                          : "border border-slate-200 bg-white text-slate-700 hover:border-blue-300"
                      }`}
                    >
                      All ({result.total_entities})
                    </button>
                    {ENTITY_CATEGORY_META.map((cat) => {
                      const count = result.entity_counts?.[cat.id] ?? 0;
                      if (count === 0) return null;
                      const active = selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedCategory(cat.id)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                            active
                              ? "bg-blue-600 text-white shadow-xs"
                              : "border border-slate-200 bg-white text-slate-700 hover:border-blue-300"
                          }`}
                        >
                          {cat.label} ({count})
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Empty Results Notice */}
                {result.total_entities === 0 && (
                  <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">No named entities were detected in this PDF.</p>
                        <p className="mt-1 text-xs text-amber-800">
                          DocuMate AI returns an empty list rather than inventing ungrounded entities.
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {/* Categorized Entity Cards */}
                {groupedCategories.map((group) => {
                  const Icon = group.icon;
                  return (
                    <section
                      key={group.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-2">
                          <Icon className="h-4 w-4 text-violet-600" aria-hidden="true" />
                          <h3 className="text-sm font-bold text-slate-900">
                            {group.label}
                          </h3>
                        </div>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${group.badgeCls}`}
                        >
                          {group.items.length}
                        </span>
                      </div>

                      <ul className="mt-3 divide-y divide-slate-100">
                        {group.items.map((ent, idx) => (
                          <li key={`${group.id}-${idx}`} className="py-3 first:pt-1 last:pb-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold text-slate-900">
                                  {ent.entity_text}
                                </p>
                                {ent.normalized_value &&
                                  ent.normalized_value !== ent.entity_text && (
                                    <p className="mt-0.5 text-xs text-slate-600">
                                      Normalized:{" "}
                                      <span className="font-mono font-medium text-slate-800">
                                        {ent.normalized_value}
                                      </span>
                                    </p>
                                  )}
                                {ent.context && (
                                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                                    “{ent.context}”
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    ent.certainty === "inferred"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-emerald-50 text-emerald-700"
                                  }`}
                                >
                                  {ent.certainty === "inferred" ? "Inferred" : "Explicit"}
                                </span>
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                  {SOURCE_LABELS[ent.extraction_source] || "Digital Text"}
                                </span>
                              </div>
                            </div>

                            {ent.page_numbers?.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {ent.page_numbers.map((pageNum) => (
                                  <button
                                    key={`${group.id}-${idx}-p${pageNum}`}
                                    type="button"
                                    onClick={() =>
                                      setActivePageRef({
                                        document_id: result.document_id,
                                        document_filename: result.document_filename,
                                        page_number: pageNum,
                                        source_type:
                                          ent.extraction_source === "ocr"
                                            ? "ocr"
                                            : "digital_text",
                                        excerpt: ent.context || ent.entity_text,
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
                          </li>
                        ))}
                      </ul>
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
