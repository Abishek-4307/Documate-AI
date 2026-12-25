import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  Loader2,
  Quote,
  Sparkles,
} from "lucide-react";
import { analyzePdfContextually } from "../services/api";
import Button from "./Button";

function resolveDir(direction) {
  if (direction === "rtl") return "rtl";
  if (direction === "mixed") return "auto";
  return "ltr";
}

function PageRefChips({ documentId, filename, pages, onInspectCitation }) {
  if (!pages || pages.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {pages.map((pno) => (
        <button
          key={`${documentId}-${pno}`}
          type="button"
          onClick={() =>
            onInspectCitation?.({
              document_id: documentId,
              document_filename: filename,
              page_number: pno,
              source_type: "digital_text",
              excerpt: `Page ${pno} reference`,
            })
          }
          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
        >
          <BookOpen className="h-3 w-3" aria-hidden="true" />
          <span>p. {pno}</span>
        </button>
      ))}
    </div>
  );
}

export default function ContextualAnalysisPanel({
  selectedDocument,
  languages = [],
  byokConfigured = true,
  result,
  onResultChange,
  onInspectCitation,
  onHistoryUpdated,
}) {
  const [analysisLanguage, setAnalysisLanguage] = useState("en");
  const [analysisDepth, setAnalysisDepth] = useState("standard");
  const [pageStart, setPageStart] = useState("");
  const [pageEnd, setPageEnd] = useState("");
  const [ocrLanguage, setOcrLanguage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleRun(event) {
    event.preventDefault();
    if (!selectedDocument || isLoading) return;
    setError("");

    const parsedStart = pageStart.trim() ? Number(pageStart.trim()) : null;
    const parsedEnd = pageEnd.trim() ? Number(pageEnd.trim()) : null;
    if (
      (parsedStart !== null && (!Number.isInteger(parsedStart) || parsedStart < 1)) ||
      (parsedEnd !== null && (!Number.isInteger(parsedEnd) || parsedEnd < 1))
    ) {
      setError("Page bounds must be positive whole numbers.");
      return;
    }
    if (parsedStart !== null && parsedEnd !== null && parsedStart > parsedEnd) {
      setError("Start page cannot exceed end page.");
      return;
    }

    setIsLoading(true);
    try {
      const response = await analyzePdfContextually({
        document_id: selectedDocument.id,
        analysis_language: analysisLanguage || "en",
        analysis_depth: analysisDepth,
        page_start: parsedStart,
        page_end: parsedEnd,
        ocr_language: ocrLanguage.trim() || null,
      });
      onResultChange?.(response);
      onHistoryUpdated?.();
    } catch (err) {
      setError(
        err?.message || "Contextual analysis failed. Please verify your settings and try again."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleRun}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Contextual &amp; Thematic Analysis
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Uncover document intent, explicit vs inferred context, themes, rhetorical framing, assumptions, and evidence gaps.
            </p>
          </div>
          {selectedDocument && (
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700">
              Selected: {selectedDocument.original_filename} ({selectedDocument.page_count}p)
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="ctx-analysis-language"
              className="block text-xs font-semibold text-slate-700"
            >
              Output Language
            </label>
            <select
              id="ctx-analysis-language"
              value={analysisLanguage}
              onChange={(e) => setAnalysisLanguage(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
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
              htmlFor="ctx-analysis-depth"
              className="block text-xs font-semibold text-slate-700"
            >
              Analysis Depth
            </label>
            <select
              id="ctx-analysis-depth"
              value={analysisDepth}
              onChange={(e) => setAnalysisDepth(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="standard">Standard</option>
              <option value="detailed">Detailed</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ctx-page-start"
              className="block text-xs font-semibold text-slate-700"
            >
              Page Start (Optional)
            </label>
            <input
              id="ctx-page-start"
              type="number"
              min={1}
              max={10000}
              value={pageStart}
              onChange={(e) => setPageStart(e.target.value)}
              placeholder="1"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ctx-page-end"
              className="block text-xs font-semibold text-slate-700"
            >
              Page End (Optional)
            </label>
            <input
              id="ctx-page-end"
              type="number"
              min={1}
              max={10000}
              value={pageEnd}
              onChange={(e) => setPageEnd(e.target.value)}
              placeholder="Auto (max 40)"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ctx-ocr-lang"
              className="block text-xs font-semibold text-slate-700"
            >
              OCR Language (Optional)
            </label>
            <input
              id="ctx-ocr-lang"
              type="text"
              value={ocrLanguage}
              onChange={(e) => setOcrLanguage(e.target.value)}
              placeholder="e.g. eng, hin"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Preserves original-language quotes and distinguishes explicit facts from inferred context (up to 40 pages per request).
          </p>
          <Button
            type="submit"
            disabled={!selectedDocument || !byokConfigured || isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Analyzing Context...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Run Contextual Analysis</span>
              </>
            )}
          </Button>
        </div>
      </form>

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center"
        >
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Analyzing themes, purpose, and evidence...
          </p>
        </div>
      ) : !result ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <BrainCircuit className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            No contextual analysis run yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Choose a PDF above and run contextual analysis to inspect themes, tone, and reasoning gaps.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Status & Telemetry Header */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                  {result.document?.filename} • Pages {result.document?.page_start}–
                  {result.document?.page_end} of {result.document?.total_document_pages}
                </p>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  Overall Summary
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {result.source_language?.detected_primary_language && (
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">
                    Source: {result.source_language.detected_primary_language.english_name}
                  </span>
                )}
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                  Output: {result.analysis_language?.english_name}
                </span>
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
            </div>

            <p className="mt-3 text-sm leading-relaxed text-slate-700">
              {result.overall_summary}
            </p>

            {(result.processing_warnings?.length > 0 ||
              result.uncertainty_indicators?.length > 0) && (
              <div
                role="status"
                className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900"
              >
                {result.processing_warnings?.length > 0 && (
                  <div>
                    <p className="font-semibold">Processing &amp; OCR Warnings:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {result.processing_warnings.map((w, idx) => (
                        <li key={`ctx-warn-${idx}`}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {result.uncertainty_indicators?.length > 0 && (
                  <div>
                    <p className="font-semibold">Uncertainty Indicators:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {result.uncertainty_indicators.map((u, idx) => (
                        <li key={`ctx-unc-${idx}`}>{u}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Purpose & Tone Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h4 className="text-sm font-bold text-slate-900">Document Purpose &amp; Context</h4>
              <p className="mt-2 text-sm font-medium text-slate-800">
                {result.document_purpose?.primary_intent}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  {result.document_purpose?.context_type}
                </span>
                <span className="rounded-md bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
                  Purpose: {result.document_purpose?.communication_purpose}
                </span>
              </div>
              {result.document_purpose?.background_context?.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {result.document_purpose.background_context.map((item, idx) => (
                    <li
                      key={`bg-${idx}`}
                      className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700"
                    >
                      <span
                        className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          item.basis === "explicit"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {item.basis}
                      </span>
                      {item.statement}
                      <PageRefChips
                        documentId={result.document?.document_id}
                        filename={result.document?.filename}
                        pages={item.page_references}
                        onInspectCitation={onInspectCitation}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h4 className="text-sm font-bold text-slate-900">
                Tone, Style &amp; Intended Audience
              </h4>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Tone</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {result.tone_and_style?.overall_tone}
                  </dd>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Formality / Complexity</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {result.tone_and_style?.formality} /{" "}
                    {result.tone_and_style?.technical_complexity}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Style:</span>{" "}
                {result.tone_and_style?.writing_style}
              </p>
              {result.tone_and_style?.intended_audience && (
                <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">
                    Audience: {result.tone_and_style.intended_audience.description}
                  </p>
                  <p className="mt-1 text-slate-600">
                    Basis: {result.tone_and_style.intended_audience.inference_basis}
                  </p>
                </div>
              )}
            </section>
          </div>

          {/* Themes */}
          {(result.main_themes?.length > 0 || result.secondary_themes?.length > 0) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h4 className="text-sm font-bold text-slate-900">Thematic Analysis</h4>
              {result.thematic_progression && (
                <p className="mt-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Progression:</span>{" "}
                  {result.thematic_progression}
                </p>
              )}
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                {result.main_themes?.map((theme, idx) => (
                  <div
                    key={`main-theme-${idx}`}
                    className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5 text-xs"
                  >
                    <p className="font-bold text-slate-900">Main Theme: {theme.theme}</p>
                    <p className="mt-1 text-slate-700">{theme.description}</p>
                    {theme.subthemes?.length > 0 && (
                      <p className="mt-1.5 text-slate-600">
                        Subthemes: {theme.subthemes.join(", ")}
                      </p>
                    )}
                    <PageRefChips
                      documentId={result.document?.document_id}
                      filename={result.document?.filename}
                      pages={theme.page_references}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
                {result.secondary_themes?.map((theme, idx) => (
                  <div
                    key={`sec-theme-${idx}`}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
                  >
                    <p className="font-bold text-slate-900">Secondary Theme: {theme.theme}</p>
                    <p className="mt-1 text-slate-700">{theme.description}</p>
                    <PageRefChips
                      documentId={result.document?.document_id}
                      filename={result.document?.filename}
                      pages={theme.page_references}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Arguments, Conclusions, Assumptions, Gaps & Rhetorical Signals */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {(result.key_arguments?.length > 0 || result.conclusions?.length > 0) && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Key Arguments &amp; Conclusions
                </h4>
                {result.key_arguments?.map((arg, idx) => (
                  <div key={`arg-${idx}`} className="rounded-xl bg-slate-50 p-3 text-xs">
                    <p className="font-semibold text-slate-900">{arg.claim}</p>
                    <p className="mt-1 text-slate-700">{arg.reasoning}</p>
                    <PageRefChips
                      documentId={result.document?.document_id}
                      filename={result.document?.filename}
                      pages={arg.page_references}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
                {result.conclusions?.map((concl, idx) => (
                  <div
                    key={`concl-${idx}`}
                    className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-3 text-xs"
                  >
                    <p className="font-semibold text-emerald-950">Conclusion: {concl.statement}</p>
                    <PageRefChips
                      documentId={result.document?.document_id}
                      filename={result.document?.filename}
                      pages={concl.page_references}
                      onInspectCitation={onInspectCitation}
                    />
                  </div>
                ))}
              </section>
            )}

            {(result.assumptions?.length > 0 ||
              result.evidence_gaps?.length > 0 ||
              result.contradictions?.length > 0 ||
              result.rhetorical_signals?.length > 0) && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Assumptions, Gaps, Tensions &amp; Framing
                </h4>
                {result.assumptions?.map((item, idx) => (
                  <div key={`asmp-${idx}`} className="rounded-xl bg-slate-50 p-3 text-xs">
                    <span className="font-bold uppercase text-slate-600">
                      {item.assumption_type} Assumption:
                    </span>{" "}
                    {item.statement}
                  </div>
                ))}
                {result.evidence_gaps?.map((gap, idx) => (
                  <div
                    key={`gap-${idx}`}
                    className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs"
                  >
                    <span className="font-bold text-amber-900">Evidence Gap ({gap.topic}):</span>{" "}
                    {gap.description}
                  </div>
                ))}
                {result.contradictions?.map((c, idx) => (
                  <div
                    key={`contra-${idx}`}
                    className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-xs"
                  >
                    <span className="font-bold text-rose-900">Tension / Contradiction:</span>{" "}
                    {c.description}
                  </div>
                ))}
                {result.rhetorical_signals?.map((r, idx) => (
                  <div key={`rhet-${idx}`} className="rounded-xl bg-violet-50/60 p-3 text-xs">
                    <span className="font-bold text-violet-900">{r.technique}:</span>{" "}
                    {r.framing_effect}
                  </div>
                ))}
              </section>
            )}
          </div>

          {/* Original-Language Supporting Quotations */}
          {result.supporting_quotations?.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Quote className="h-4 w-4 text-blue-600" aria-hidden="true" />
                <span>Preserved Supporting Quotations</span>
              </h4>
              <div className="mt-3 space-y-2.5">
                {result.supporting_quotations.map((q, idx) => (
                  <div
                    key={`ctx-quote-${idx}`}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
                  >
                    <blockquote
                      dir={resolveDir(q.direction)}
                      className={`font-medium text-slate-900 ${
                        q.direction === "rtl" ? "text-right" : "text-left"
                      }`}
                    >
                      &ldquo;{q.quote}&rdquo;
                    </blockquote>
                    {q.translated_gloss && (
                      <p className="mt-1 text-slate-600">Gloss: {q.translated_gloss}</p>
                    )}
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onInspectCitation?.({
                            document_id: result.document?.document_id,
                            document_filename: result.document?.filename,
                            page_number: q.page_number,
                            source_type: q.extraction_source,
                            excerpt: q.quote,
                          })
                        }
                        className="rounded-md border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                      >
                        Page {q.page_number} ({q.extraction_source})
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
