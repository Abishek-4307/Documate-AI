import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  GitCompareArrows,
  Loader2,
  Quote,
  X,
} from "lucide-react";
import { analyzeCrossLanguageDocuments } from "../services/api";
import Button from "./Button";
import DocumentSelector from "./DocumentSelector";

export const MIN_CROSS_DOCS = 2;
export const MAX_CROSS_DOCS = 5;

function resolveDir(direction) {
  if (direction === "rtl") return "rtl";
  if (direction === "mixed") return "auto";
  return "ltr";
}

function CitationChips({ citations, onInspectCitation }) {
  if (!citations || citations.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {citations.map((cit, idx) =>
        (cit.page_references || []).map((pno) => (
          <button
            key={`${cit.document_id}-${pno}-${idx}`}
            type="button"
            onClick={() =>
              onInspectCitation?.({
                document_id: cit.document_id,
                document_filename: cit.filename,
                page_number: pno,
                source_type: "digital_text",
                excerpt: `${cit.filename} Page ${pno}`,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
          >
            <BookOpen className="h-3 w-3" aria-hidden="true" />
            <span>
              {cit.filename} p.{pno}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

export default function CrossLanguageAnalysisPanel({
  languages = [],
  byokConfigured = true,
  result,
  onResultChange,
  onInspectCitation,
  onHistoryUpdated,
}) {
  const [selectedDocs, setSelectedDocs] = useState([]);
  const [pageRanges, setPageRanges] = useState({});
  const [analysisLanguage, setAnalysisLanguage] = useState("en");
  const [analysisDepth, setAnalysisDepth] = useState("standard");
  const [ocrLanguage, setOcrLanguage] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  function handleToggleDocument(doc) {
    setError("");
    setSelectedDocs((prev) => {
      const exists = prev.some((item) => item.id === doc.id);
      if (exists) {
        return prev.filter((item) => item.id !== doc.id);
      }
      if (prev.length >= MAX_CROSS_DOCS) {
        setError(`You can select at most ${MAX_CROSS_DOCS} documents for cross-language analysis.`);
        return prev;
      }
      return [...prev, doc];
    });
  }

  function handleRangeChange(docId, field, value) {
    setPageRanges((prev) => ({
      ...prev,
      [docId]: {
        ...(prev[docId] || {}),
        [field]: value,
      },
    }));
  }

  async function handleAnalyze(event) {
    event.preventDefault();
    if (isLoading) return;
    setError("");

    if (selectedDocs.length < MIN_CROSS_DOCS) {
      setError(`Select at least ${MIN_CROSS_DOCS} PDF documents to run cross-language analysis.`);
      return;
    }
    if (selectedDocs.length > MAX_CROSS_DOCS) {
      setError(`Cross-language analysis supports up to ${MAX_CROSS_DOCS} documents.`);
      return;
    }

    const formattedRanges = {};
    for (const doc of selectedDocs) {
      const cfg = pageRanges[doc.id];
      const startVal = cfg?.page_start?.trim() ? Number(cfg.page_start.trim()) : null;
      const endVal = cfg?.page_end?.trim() ? Number(cfg.page_end.trim()) : null;
      if (startVal !== null || endVal !== null) {
        if (
          (startVal !== null && (!Number.isInteger(startVal) || startVal < 1)) ||
          (endVal !== null && (!Number.isInteger(endVal) || endVal < 1))
        ) {
          setError(`Invalid page range for "${doc.original_filename}".`);
          return;
        }
        if (startVal !== null && endVal !== null && startVal > endVal) {
          setError(`Start page exceeds end page for "${doc.original_filename}".`);
          return;
        }
        formattedRanges[doc.id] = {
          page_start: startVal,
          page_end: endVal,
        };
      }
    }

    setIsLoading(true);
    try {
      const payload = {
        document_ids: selectedDocs.map((d) => d.id),
        analysis_language: analysisLanguage || "en",
        analysis_depth: analysisDepth,
        ocr_language: ocrLanguage.trim() || null,
        custom_instructions: customInstructions.trim() || null,
      };
      if (Object.keys(formattedRanges).length > 0) {
        payload.page_ranges = formattedRanges;
      }
      const response = await analyzeCrossLanguageDocuments(payload);
      onResultChange?.(response);
      onHistoryUpdated?.();
    } catch (err) {
      setError(
        err?.message || "Cross-language analysis failed. Please verify your documents and try again."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Select 2–5 Documents Across Languages
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Selected: {selectedDocs.length} / {MAX_CROSS_DOCS} (minimum {MIN_CROSS_DOCS})
            </p>
          </div>
        </div>

        <div className="mt-4">
          <DocumentSelector
            multiple
            selectedIds={selectedDocs.map((d) => d.id)}
            onAddDocument={handleToggleDocument}
          />
        </div>

        {selectedDocs.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Selected Documents &amp; Optional Page Bounds:
            </p>
            {selectedDocs.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
              >
                <span className="font-semibold text-slate-900">
                  {doc.original_filename} ({doc.page_count}p)
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={doc.page_count}
                    aria-label={`Page start for ${doc.original_filename}`}
                    placeholder="Start p."
                    value={pageRanges[doc.id]?.page_start || ""}
                    onChange={(e) => handleRangeChange(doc.id, "page_start", e.target.value)}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  <span className="text-slate-400">–</span>
                  <input
                    type="number"
                    min={1}
                    max={doc.page_count}
                    aria-label={`Page end for ${doc.original_filename}`}
                    placeholder="End p."
                    value={pageRanges[doc.id]?.page_end || ""}
                    onChange={(e) => handleRangeChange(doc.id, "page_end", e.target.value)}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${doc.original_filename}`}
                    onClick={() => handleToggleDocument(doc)}
                    className="rounded-lg p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleAnalyze} className="mt-5 space-y-4 border-t border-slate-100 pt-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="cross-analysis-lang"
                className="block text-xs font-semibold text-slate-700"
              >
                Output Language
              </label>
              <select
                id="cross-analysis-lang"
                value={analysisLanguage}
                onChange={(e) => setAnalysisLanguage(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.english_name} ({lang.native_name})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="cross-analysis-depth"
                className="block text-xs font-semibold text-slate-700"
              >
                Analysis Depth
              </label>
              <select
                id="cross-analysis-depth"
                value={analysisDepth}
                onChange={(e) => setAnalysisDepth(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="standard">Standard</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="cross-ocr-lang"
                className="block text-xs font-semibold text-slate-700"
              >
                OCR Language (Optional)
              </label>
              <input
                id="cross-ocr-lang"
                type="text"
                value={ocrLanguage}
                onChange={(e) => setOcrLanguage(e.target.value)}
                placeholder="e.g. eng"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="cross-custom-instructions"
                className="block text-xs font-semibold text-slate-700"
              >
                Comparative Focus Instructions (Optional, max 500 chars)
              </label>
              <span className="text-[11px] text-slate-500">
                {customInstructions.length} / 500
              </span>
            </div>
            <textarea
              id="cross-custom-instructions"
              rows={2}
              maxLength={500}
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="e.g., Focus on regulatory obligations, emissions metrics, and conflicting terms."
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Compares themes, agreements, contradictions, terminology shifts, and missing info across selected languages.
            </p>
            <Button
              type="submit"
              disabled={selectedDocs.length < MIN_CROSS_DOCS || !byokConfigured || isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Comparing Documents...</span>
                </>
              ) : (
                <>
                  <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
                  <span>Run Cross-language Analysis</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center"
        >
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Synthesizing cross-language comparison...
          </p>
        </div>
      ) : !result ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <GitCompareArrows className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            No cross-language analysis run yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Select 2–5 PDFs above to analyze shared concepts, contradictions, and terminology differences.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Summary & Per-Document Language Cards */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-slate-900">Cross-language Summary</h3>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  result.completeness_status === "complete"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-200 bg-amber-50 text-amber-800"
                }`}
              >
                {result.completeness_status === "complete" ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {result.completeness_status === "complete" ? "Complete" : "Partial / Warnings"}
              </span>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-slate-700">
              {result.overall_summary}
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {result.documents?.map((doc) => (
                <div
                  key={doc.document_id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                >
                  <p className="truncate font-bold text-slate-900">{doc.filename}</p>
                  <p className="mt-1 text-slate-600">
                    Language:{" "}
                    {doc.source_language?.detected_primary_language?.english_name || "Mixed / Auto"}{" "}
                    {doc.has_rtl ? "(RTL)" : ""}
                  </p>
                  <p className="mt-0.5 text-slate-500">
                    Quality: {doc.extraction_quality} • Pages {doc.page_start}–{doc.page_end}
                  </p>
                </div>
              ))}
            </div>

            {(result.processing_warnings?.length > 0 ||
              result.uncertainty_indicators?.length > 0) && (
              <div
                role="status"
                className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900"
              >
                {result.processing_warnings?.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {result.processing_warnings.map((w, idx) => (
                      <li key={`cr-warn-${idx}`}>{w}</li>
                    ))}
                  </ul>
                )}
                {result.uncertainty_indicators?.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {result.uncertainty_indicators.map((u, idx) => (
                      <li key={`cr-unc-${idx}`}>{u}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Shared & Unique Themes */}
          {(result.shared_themes?.length > 0 || result.unique_themes?.length > 0) && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                <h4 className="text-sm font-bold text-slate-900">Shared Themes</h4>
                {result.shared_themes?.map((theme, idx) => (
                  <div key={`sh-th-${idx}`} className="rounded-xl bg-blue-50/50 p-3 text-xs">
                    <p className="font-bold text-slate-900">{theme.theme}</p>
                    <p className="mt-1 text-slate-700">{theme.description}</p>
                    <CitationChips
                      citations={theme.citations}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                <h4 className="text-sm font-bold text-slate-900">Unique Themes</h4>
                {result.unique_themes?.map((ut, idx) => (
                  <div key={`uq-th-${idx}`} className="rounded-xl bg-slate-50 p-3 text-xs">
                    <p className="font-bold text-slate-900">
                      {ut.theme} ({ut.filename})
                    </p>
                    <p className="mt-1 text-slate-700">{ut.description}</p>
                    {ut.language_specific_context && (
                      <p className="mt-1 text-slate-600">
                        Context: {ut.language_specific_context}
                      </p>
                    )}
                  </div>
                ))}
              </section>
            </div>
          )}

          {/* Agreements, Disagreements, Similarities, Differences */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {(result.similarities?.length > 0 || result.agreements?.length > 0) && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-2.5">
                <h4 className="text-sm font-bold text-slate-900">
                  Similarities &amp; Agreements
                </h4>
                {[...(result.similarities || []), ...(result.agreements || [])].map((pt, idx) => (
                  <div
                    key={`sim-ag-${idx}`}
                    className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-3 text-xs"
                  >
                    <p className="font-bold text-emerald-950">{pt.topic}</p>
                    <p className="mt-1 text-slate-700">{pt.description}</p>
                    <CitationChips
                      citations={pt.citations}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
              </section>
            )}

            {(result.differences?.length > 0 || result.disagreements?.length > 0) && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-2.5">
                <h4 className="text-sm font-bold text-slate-900">
                  Differences &amp; Disagreements
                </h4>
                {[...(result.differences || []), ...(result.disagreements || [])].map((pt, idx) => (
                  <div
                    key={`dif-dis-${idx}`}
                    className="rounded-xl border border-amber-100 bg-amber-50/40 p-3 text-xs"
                  >
                    <p className="font-bold text-slate-900">
                      {pt.topic} {pt.category ? `(${pt.category})` : ""}
                    </p>
                    <p className="mt-1 text-slate-700">{pt.description}</p>
                    <CitationChips
                      citations={pt.citations}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
              </section>
            )}
          </div>

          {/* Potential Contradictions */}
          {result.potential_contradictions?.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Potential Contradictions</h4>
              {result.potential_contradictions.map((c, idx) => (
                <div
                  key={`cr-con-${idx}`}
                  className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-rose-950">{c.description}</p>
                    <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-rose-800 border border-rose-200">
                      {c.is_direct_contradiction ? "Direct Contradiction" : c.nature_of_disagreement}
                    </span>
                  </div>
                  <p className="mt-1.5 text-slate-700">{c.explanation}</p>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-lg bg-white p-2.5 border border-rose-100">
                      <p className="font-semibold text-slate-800">
                        {c.document_a_quote?.filename} (p.{c.document_a_quote?.page_number})
                      </p>
                      <blockquote
                        dir={resolveDir(c.document_a_quote?.direction)}
                        className="mt-1 text-slate-900"
                      >
                        &ldquo;{c.document_a_quote?.quote}&rdquo;
                      </blockquote>
                    </div>
                    <div className="rounded-lg bg-white p-2.5 border border-rose-100">
                      <p className="font-semibold text-slate-800">
                        {c.document_b_quote?.filename} (p.{c.document_b_quote?.page_number})
                      </p>
                      <blockquote
                        dir={resolveDir(c.document_b_quote?.direction)}
                        className="mt-1 text-slate-900"
                      >
                        &ldquo;{c.document_b_quote?.quote}&rdquo;
                      </blockquote>
                    </div>
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Terminology Differences & Missing Information */}
          {(result.terminology_differences?.length > 0 ||
            result.missing_information?.length > 0) && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {result.terminology_differences?.length > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-2.5">
                  <h4 className="text-sm font-bold text-slate-900">Terminology Differences</h4>
                  {result.terminology_differences.map((td, idx) => (
                    <div key={`term-${idx}`} className="rounded-xl bg-slate-50 p-3 text-xs">
                      <p className="font-bold text-slate-900">{td.concept}</p>
                      <p className="mt-1 text-slate-700">{td.nuance_explanation}</p>
                      <ul className="mt-2 space-y-1">
                        {td.terms_by_document?.map((entry, tIdx) => (
                          <li key={`td-${idx}-${tIdx}`} dir={resolveDir(entry.direction)}>
                            <span className="font-semibold">{entry.filename}:</span> {entry.term}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              )}

              {result.missing_information?.length > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-2.5">
                  <h4 className="text-sm font-bold text-slate-900">
                    Information Present in One Document Only
                  </h4>
                  {result.missing_information.map((mi, idx) => (
                    <div key={`miss-${idx}`} className="rounded-xl bg-slate-50 p-3 text-xs">
                      <p className="font-bold text-slate-900">{mi.topic}</p>
                      <p className="mt-1 text-slate-700">{mi.description}</p>
                      <CitationChips
                        citations={mi.citations}
                        onInspectCitation={onInspectCitation}
                      />
                    </div>
                  ))}
                </section>
              )}
            </div>
          )}

          {/* Combined Conclusions & Supporting Quotes */}
          {(result.combined_conclusions?.length > 0 ||
            result.supporting_quotations?.length > 0) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Quote className="h-4 w-4 text-blue-600" aria-hidden="true" />
                <span>Combined Conclusions &amp; Quotations</span>
              </h4>
              {result.combined_conclusions?.map((cc, idx) => (
                <div key={`cc-${idx}`} className="rounded-xl bg-blue-50/40 p-3 text-xs">
                  <p className="font-semibold text-slate-900">{cc.statement}</p>
                  <CitationChips
                    citations={cc.citations}
                    onInspectCitation={onInspectCitation}
                  />
                </div>
              ))}
              {result.supporting_quotations?.map((q, idx) => (
                <div key={`sq-${idx}`} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <p className="font-semibold text-slate-700">
                    {q.filename} — Page {q.page_number}
                  </p>
                  <blockquote dir={resolveDir(q.direction)} className="mt-1 text-slate-900">
                    &ldquo;{q.quote}&rdquo;
                  </blockquote>
                  {q.translated_gloss && (
                    <p className="mt-1 text-slate-600">Gloss: {q.translated_gloss}</p>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
