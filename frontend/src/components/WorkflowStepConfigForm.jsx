import { FileText } from "lucide-react";

const OCR_LANGUAGES = [
  { value: "eng", label: "English (eng)" },
  { value: "spa", label: "Spanish (spa)" },
  { value: "fra", label: "French (fra)" },
  { value: "deu", label: "German (deu)" },
  { value: "ita", label: "Italian (ita)" },
  { value: "por", label: "Portuguese (por)" },
  { value: "ara", label: "Arabic (ara)" },
  { value: "hin", label: "Hindi (hin)" },
];

const REPORT_TYPES = [
  { value: "executive_summary", label: "Executive Summary" },
  { value: "comprehensive_research", label: "Comprehensive Research" },
  { value: "comparative_analysis", label: "Comparative Analysis" },
  { value: "technical_report", label: "Technical Report" },
  { value: "business_analysis", label: "Business Analysis" },
  { value: "academic_report", label: "Academic Report" },
  { value: "custom", label: "Custom Report" },
];

const TEMPLATE_OPTIONS = [
  { value: "", label: "Automatic (Match Report Type)" },
  { value: "executive", label: "Executive Layout" },
  { value: "comprehensive_research", label: "Comprehensive Research Layout" },
  { value: "comparison", label: "Comparative Layout" },
  { value: "technical", label: "Technical Layout" },
  { value: "academic", label: "Academic Layout" },
];

export default function WorkflowStepConfigForm({
  step,
  availableDocuments = [],
  onChangeConfig,
}) {
  const cfg = step.configuration || {};
  const stepType = step.step_type;
  const idPrefix = `wf-step-${step.step_order}`;

  function updateField(field, value) {
    onChangeConfig({
      ...cfg,
      [field]: value,
    });
  }

  function toggleDocumentOverride(docId) {
    const current = Array.isArray(cfg.document_ids) ? cfg.document_ids : [];
    const exists = current.includes(docId);
    const next = exists
      ? current.filter((id) => id !== docId)
      : [...current, docId].slice(0, 10);
    updateField("document_ids", next.length > 0 ? next : null);
  }

  const selectedDocIds = Array.isArray(cfg.document_ids) ? cfg.document_ids : [];

  return (
    <div className="space-y-4 border-t border-slate-200 pt-4">
      {stepType === "document_indexing" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`${idPrefix}-ocr`}
              className="block text-xs font-semibold text-slate-700"
            >
              OCR Language (for scanned PDFs)
            </label>
            <select
              id={`${idPrefix}-ocr`}
              value={cfg.ocr_language || "eng"}
              onChange={(e) => updateField("ocr_language", e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
            >
              {OCR_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end pb-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(cfg.force_reindex)}
                onChange={(e) => updateField("force_reindex", e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Force re-index already indexed documents</span>
            </label>
          </div>
        </div>
      )}

      {stepType === "document_analysis" && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor={`${idPrefix}-focus`}
              className="block text-xs font-semibold text-slate-700"
            >
              Analysis Focus *
            </label>
            <textarea
              id={`${idPrefix}-focus`}
              rows={2}
              maxLength={2000}
              value={cfg.focus || ""}
              onChange={(e) => updateField("focus", e.target.value)}
              placeholder="Specify themes, risks, dates, or takeaways to extract..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </div>
        </div>
      )}

      {(stepType === "research_qa" || stepType === "deep_reasoning") && (
        <div>
          <label
            htmlFor={`${idPrefix}-question`}
            className="block text-xs font-semibold text-slate-700"
          >
            {stepType === "deep_reasoning"
              ? "Deep Reasoning Question *"
              : "Research Question *"}
          </label>
          <textarea
            id={`${idPrefix}-question`}
            rows={2}
            maxLength={4000}
            value={cfg.question || ""}
            onChange={(e) => updateField("question", e.target.value)}
            placeholder="Enter the question this step should answer across the session PDFs..."
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>
      )}

      {stepType === "document_comparison" && (
        <div>
          <label
            htmlFor={`${idPrefix}-comparison-focus`}
            className="block text-xs font-semibold text-slate-700"
          >
            Comparison Focus *
          </label>
          <textarea
            id={`${idPrefix}-comparison-focus`}
            rows={2}
            maxLength={2000}
            value={cfg.comparison_focus || ""}
            onChange={(e) => updateField("comparison_focus", e.target.value)}
            placeholder="Describe what to compare across documents (metrics, differences, conflicts)..."
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>
      )}

      {stepType === "report_generation" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor={`${idPrefix}-report-type`}
                className="block text-xs font-semibold text-slate-700"
              >
                Report Type
              </label>
              <select
                id={`${idPrefix}-report-type`}
                value={cfg.report_type || "comprehensive_research"}
                onChange={(e) => updateField("report_type", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
              >
                {REPORT_TYPES.map((rt) => (
                  <option key={rt.value} value={rt.value}>
                    {rt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-detail-level`}
                className="block text-xs font-semibold text-slate-700"
              >
                Detail Level
              </label>
              <select
                id={`${idPrefix}-detail-level`}
                value={cfg.detail_level || "standard"}
                onChange={(e) => updateField("detail_level", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
              >
                <option value="concise">Concise</option>
                <option value="standard">Standard</option>
                <option value="comprehensive">Comprehensive</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-reasoning-mode`}
                className="block text-xs font-semibold text-slate-700"
              >
                Synthesis Mode
              </label>
              <select
                id={`${idPrefix}-reasoning-mode`}
                value={cfg.reasoning_mode || "deep"}
                onChange={(e) => updateField("reasoning_mode", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
              >
                <option value="deep">Deep Multi-Step</option>
                <option value="standard">Standard</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-instructions`}
              className="block text-xs font-semibold text-slate-700"
            >
              Report Instructions *
            </label>
            <textarea
              id={`${idPrefix}-instructions`}
              rows={2}
              maxLength={4000}
              value={cfg.instructions || ""}
              onChange={(e) => updateField("instructions", e.target.value)}
              placeholder="Describe the sections, findings, and synthesis goals for the generated PDF report..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor={`${idPrefix}-title`}
                className="block text-xs font-semibold text-slate-700"
              >
                Report Title (Optional)
              </label>
              <input
                id={`${idPrefix}-title`}
                type="text"
                maxLength={200}
                value={cfg.title || ""}
                onChange={(e) => updateField("title", e.target.value)}
                placeholder="Auto-generated if blank"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-audience`}
                className="block text-xs font-semibold text-slate-700"
              >
                Target Audience (Optional)
              </label>
              <input
                id={`${idPrefix}-audience`}
                type="text"
                maxLength={120}
                value={cfg.audience || ""}
                onChange={(e) => updateField("audience", e.target.value)}
                placeholder="e.g., Executive Leadership"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-output-filename`}
                className="block text-xs font-semibold text-slate-700"
              >
                Output Filename (Optional)
              </label>
              <input
                id={`${idPrefix}-output-filename`}
                type="text"
                maxLength={180}
                value={cfg.output_filename || ""}
                onChange={(e) => updateField("output_filename", e.target.value)}
                placeholder="e.g., workflow_report.pdf"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label
                htmlFor={`${idPrefix}-template`}
                className="block text-xs font-semibold text-slate-700"
              >
                Template
              </label>
              <select
                id={`${idPrefix}-template`}
                value={cfg.template_id || ""}
                onChange={(e) => updateField("template_id", e.target.value || null)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                {TEMPLATE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-page-size`}
                className="block text-xs font-semibold text-slate-700"
              >
                Page Size
              </label>
              <select
                id={`${idPrefix}-page-size`}
                value={cfg.page_size || "a4"}
                onChange={(e) => updateField("page_size", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="a4">A4</option>
                <option value="letter">US Letter</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-font-family`}
                className="block text-xs font-semibold text-slate-700"
              >
                Font Family
              </label>
              <select
                id={`${idPrefix}-font-family`}
                value={cfg.font_family || "liberation_sans"}
                onChange={(e) => updateField("font_family", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="liberation_sans">Liberation Sans</option>
                <option value="liberation_serif">Liberation Serif</option>
                <option value="liberation_mono">Liberation Mono</option>
                <option value="noto_sans">Noto Sans</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-font-size`}
                className="block text-xs font-semibold text-slate-700"
              >
                Font Size
              </label>
              <select
                id={`${idPrefix}-font-size`}
                value={cfg.font_size || "standard"}
                onChange={(e) => updateField("font_size", e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="compact">Compact</option>
                <option value="standard">Standard</option>
                <option value="large">Large</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.include_title_page !== false}
                onChange={(e) => updateField("include_title_page", e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Title page</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(cfg.include_table_of_contents)}
                onChange={(e) =>
                  updateField("include_table_of_contents", e.target.checked)
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Table of contents</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.include_references !== false}
                onChange={(e) => updateField("include_references", e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>References</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.allow_font_fallback !== false}
                onChange={(e) => updateField("allow_font_fallback", e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Allow font fallback</span>
            </label>
          </div>
        </div>
      )}

      {/* Shared Retrieval / OCR / Context Settings for Analysis, Q&A, Reasoning, Comparison, Report */}
      {stepType !== "document_indexing" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {stepType !== "report_generation" && (
            <div>
              <label
                htmlFor={`${idPrefix}-topk`}
                className="block text-xs font-semibold text-slate-700"
              >
                Top Evidence Chunks (
                {stepType === "document_comparison" ? "2–16" : "1–16"})
              </label>
              <input
                id={`${idPrefix}-topk`}
                type="number"
                min={stepType === "document_comparison" ? 2 : 1}
                max={16}
                value={cfg.top_k ?? (stepType === "document_comparison" ? 12 : 10)}
                onChange={(e) => updateField("top_k", Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          )}

          <div>
            <label
              htmlFor={`${idPrefix}-ocr-lang`}
              className="block text-xs font-semibold text-slate-700"
            >
              OCR Language
            </label>
            <select
              id={`${idPrefix}-ocr-lang`}
              value={cfg.ocr_language || "eng"}
              onChange={(e) => updateField("ocr_language", e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              {OCR_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end pb-1.5">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={cfg.use_upstream_context !== false}
                onChange={(e) =>
                  updateField("use_upstream_context", e.target.checked)
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Include findings from prerequisite steps</span>
            </label>
          </div>
        </div>
      )}

      {/* Optional Step-Level Document Scope Override */}
      {availableDocuments.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Target PDF Override (Optional — leave unchecked to use all session PDFs)
            </span>
            {selectedDocIds.length > 0 && (
              <button
                type="button"
                onClick={() => updateField("document_ids", null)}
                className="text-xs font-medium text-blue-600 hover:text-blue-800"
              >
                Clear ({selectedDocIds.length})
              </button>
            )}
          </div>
          {stepType === "document_comparison" &&
            selectedDocIds.length > 0 &&
            selectedDocIds.length < 2 && (
              <p className="mt-1 text-[11px] font-medium text-amber-800">
                Document Comparison requires at least 2 selected PDFs if specifying an override.
              </p>
            )}
          <div className="mt-2 grid max-h-32 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {availableDocuments.map((doc) => {
              const checked = selectedDocIds.includes(doc.id);
              return (
                <label
                  key={doc.id}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                    checked
                      ? "border-blue-500 bg-blue-50 text-blue-900"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDocumentOverride(doc.id)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <FileText className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
                  <span className="truncate">{doc.original_filename}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
