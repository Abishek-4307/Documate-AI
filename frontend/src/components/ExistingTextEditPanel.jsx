import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Bold,
  CheckCircle2,
  Download,
  Eye,
  Italic,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Underline,
} from "lucide-react";
import Button from "./Button";

/**
 * Right-hand inspector panel for genuine Step 2 existing-PDF-text editing.
 * Initializes controls from extracted metadata, separates client preview from
 * authoritative backend replacement, and requires confirmation before commit.
 */
export default function ExistingTextEditPanel({
  activePage,
  pageText,
  extractedSpans = [],
  isLoadingPageText,
  pageTextError,
  onReloadPageText,
  isResolvingTarget,
  resolutionError,
  resolvedTarget,
  onSelectSpanQuick,
  onClearSelection,
  replacementText,
  onReplacementTextChange,
  formatting,
  initialFormatting,
  onFormattingChange,
  onResetFormatting,
  showClientPreview,
  onToggleClientPreview,
  allowMarginExpansion,
  onToggleAllowMarginExpansion,
  outputFilename,
  onOutputFilenameChange,
  fontOptions = [],
  fontCapabilities = null,
  isReplacing,
  replaceError,
  replaceResult,
  onApplyReplacement,
  onDeleteExistingText,
  onDownloadReplaced,
  isDownloadingReplaced,
}) {
  const [confirmMode, setConfirmMode] = useState(null);

  // Reset confirmation gate whenever target resolution or text changes cleanly
  useEffect(() => {
    setConfirmMode(null);
  }, [resolvedTarget?.target_id, activePage]);

  const hasOverriddenFormatting = Boolean(
    formatting &&
      initialFormatting &&
      Object.keys(initialFormatting).some(
        (key) => formatting[key] !== initialFormatting[key]
      )
  );

  const canApply =
    Boolean(resolvedTarget) &&
    Boolean(replacementText?.trim()) &&
    !isResolvingTarget &&
    !isReplacing;

  const detectedStyle = resolvedTarget?.detected_style;
  const targetWarnings = [
    ...(resolvedTarget?.warnings || []),
    ...(detectedStyle?.is_fallback_font &&
    detectedStyle?.fallback_note &&
    !(resolvedTarget?.warnings || []).includes(detectedStyle.fallback_note)
      ? [detectedStyle.fallback_note]
      : []),
  ];

  return (
    <aside
      data-testid="existing-text-edit-panel"
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Edit Existing Text
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Click or drag across PDF text to redact &amp; replace actual PDF text.
          </p>
        </div>
        {resolvedTarget && (
          <button
            type="button"
            onClick={() => {
              setConfirmMode(null);
              onClearSelection?.();
            }}
            className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
          >
            Clear
          </button>
        )}
      </div>

      {/* Page Extraction Status */}
      {isLoadingPageText && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          <Loader2
            className="h-4 w-4 animate-spin text-blue-600"
            aria-hidden="true"
          />
          <span>Extracting page {activePage} text spans...</span>
        </div>
      )}

      {pageTextError && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
        >
          <p className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{pageTextError}</span>
          </p>
          <button
            type="button"
            onClick={onReloadPageText}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Retry Extraction</span>
          </button>
        </div>
      )}

      {!isLoadingPageText && !pageTextError && pageText && !pageText.has_extractable_text && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
        >
          <p className="font-semibold">
            {pageText.is_likely_scanned
              ? "Scanned Page Detected"
              : "No Extractable Text on Page"}
          </p>
          <p className="mt-1 text-amber-800">
            {pageText.is_likely_scanned
              ? "This page appears to be an image scan with no selectable PDF text spans. Run OCR PDF first, or switch to Add Overlays to annotate."
              : "This page contains zero extractable text spans to modify."}
          </p>
        </div>
      )}

      {/* Keyboard-Accessible Extracted Span Selector & Empty-Selection Guidance */}
      {!isLoadingPageText &&
        !pageTextError &&
        pageText?.has_extractable_text &&
        !resolvedTarget &&
        !isResolvingTarget && (
          <div className="space-y-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3.5 text-xs text-slate-600">
            <p className="font-medium text-slate-800">
              Select text inside page {activePage}
            </p>
            <p>
              Click any word or drag across adjacent text spans in the PDF.js
              viewer to inspect its extracted font and replace it cleanly.
            </p>
            {extractedSpans.length > 0 && (
              <div>
                <label
                  htmlFor="quick-span-select"
                  className="block text-[11px] font-medium text-slate-600"
                >
                  Or pick an extracted span ({extractedSpans.length} on page)
                </label>
                <select
                  id="quick-span-select"
                  value=""
                  onChange={(e) => {
                    const chosen = extractedSpans.find(
                      (s) => s.span_id === e.target.value
                    );
                    if (chosen) onSelectSpanQuick?.(chosen);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="">Choose extracted text span...</option>
                  {extractedSpans
                    .filter((s) => s.text?.trim())
                    .slice(0, 100)
                    .map((s) => (
                      <option key={s.span_id} value={s.span_id}>
                        {s.text.length > 48
                          ? `${s.text.slice(0, 48)}...`
                          : s.text}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>
        )}

      {/* Resolving Selection Spinner / Errors */}
      {isResolvingTarget && (
        <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-xs text-blue-800">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Resolving exact backend selection target...</span>
        </div>
      )}

      {resolutionError && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
        >
          <p className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{resolutionError}</span>
          </p>
          <button
            type="button"
            onClick={onReloadPageText}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Re-extract Page Text</span>
          </button>
        </div>
      )}

      {/* Resolved Target Editing Form */}
      {resolvedTarget && formatting && (
        <div className="space-y-3.5 border-t border-slate-100 pt-3">
          {/* Original Selected Text Display */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Original Selected Text
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {resolvedTarget.matched_span_ids.length}{" "}
                {resolvedTarget.matched_span_ids.length === 1 ? "span" : "spans"}
                {Math.abs(resolvedTarget.text_angle_deg) >= 1
                  ? ` • ${Math.round(resolvedTarget.text_angle_deg)}°`
                  : ""}
              </span>
            </div>
            <div
              data-testid="original-selected-text"
              className="mt-1 max-h-24 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs whitespace-pre-wrap text-slate-700"
            >
              {resolvedTarget.resolved_text}
            </div>
            {detectedStyle && (
              <p className="mt-1 text-[11px] text-slate-500">
                Detected: {detectedStyle.font_name_raw || "Embedded Font"} •{" "}
                {Number(detectedStyle.font_size_pt).toFixed(1)} pt •{" "}
                {detectedStyle.color}
              </p>
            )}
          </div>

          {/* Target Warnings (Fallback Font / Multiline) */}
          {targetWarnings.length > 0 && (
            <div
              data-testid="target-warnings-box"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 p-2.5 text-[11px] text-amber-900"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <ul className="space-y-0.5">
                {targetWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Replacement Text Input */}
          <div>
            <label
              htmlFor="existing-replacement-text"
              className="block text-xs font-medium text-slate-700"
            >
              Replacement Text
            </label>
            <textarea
              id="existing-replacement-text"
              rows={3}
              maxLength={8000}
              value={replacementText}
              onChange={(e) => {
                setConfirmMode(null);
                onReplacementTextChange(e.target.value);
              }}
              placeholder="Enter replacement PDF text..."
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Formatting Controls (Initialized from Extracted Metadata) */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Typography &amp; Overrides
              </span>
              {hasOverriddenFormatting && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmMode(null);
                    onResetFormatting?.();
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div>
              <label
                htmlFor="existing-font-family"
                className="block text-[11px] font-medium text-slate-700"
              >
                Font Family (Verified Bundled Fonts)
              </label>
              <select
                id="existing-font-family"
                value={formatting.font_family}
                onChange={(e) => {
                  setConfirmMode(null);
                  onFormattingChange({ font_family: e.target.value });
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {fontOptions.map((font) => (
                  <option key={font.family_id} value={font.family_id}>
                    {font.display_name}
                  </option>
                ))}
              </select>
              {fontCapabilities?.host_fallback_scripts && (
                <p className="mt-1 text-[10px] text-slate-500">
                  Bundled fonts natively support Latin &amp; Cyrillic
                  {fontCapabilities.host_fallback_scripts.length > 0
                    ? `; permitted host fallbacks available for: ${fontCapabilities.host_fallback_scripts.join(", ")}.`
                    : "."}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="existing-font-size"
                  className="block text-[11px] font-medium text-slate-700"
                >
                  Size (pt)
                </label>
                <input
                  id="existing-font-size"
                  type="number"
                  min={6}
                  max={144}
                  step={0.5}
                  value={formatting.font_size}
                  onChange={(e) => {
                    const size = Math.min(
                      144,
                      Math.max(6, Number(e.target.value) || 12)
                    );
                    setConfirmMode(null);
                    onFormattingChange({ font_size: size });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="existing-text-color"
                  className="block text-[11px] font-medium text-slate-700"
                >
                  Color
                </label>
                <input
                  id="existing-text-color"
                  type="color"
                  value={formatting.color}
                  onChange={(e) => {
                    setConfirmMode(null);
                    onFormattingChange({ color: e.target.value });
                  }}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: "bold", label: "Existing Bold", icon: Bold },
                { key: "italic", label: "Existing Italic", icon: Italic },
                {
                  key: "underline",
                  label: "Existing Underline",
                  icon: Underline,
                },
              ].map((fmt) => {
                const Icon = fmt.icon;
                const active = Boolean(formatting[fmt.key]);
                return (
                  <button
                    key={fmt.key}
                    type="button"
                    aria-label={fmt.label}
                    aria-pressed={active}
                    onClick={() => {
                      setConfirmMode(null);
                      onFormattingChange({ [fmt.key]: !active });
                    }}
                    className={`rounded-lg border p-1.5 transition-colors ${
                      active
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="existing-text-align"
                  className="block text-[11px] font-medium text-slate-700"
                >
                  Alignment
                </label>
                <select
                  id="existing-text-align"
                  value={formatting.align}
                  onChange={(e) => {
                    setConfirmMode(null);
                    onFormattingChange({ align: e.target.value });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                  <option value="justify">Justify</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="existing-text-direction"
                  className="block text-[11px] font-medium text-slate-700"
                >
                  Direction
                </label>
                <select
                  id="existing-text-direction"
                  value={formatting.text_direction}
                  onChange={(e) => {
                    setConfirmMode(null);
                    onFormattingChange({ text_direction: e.target.value });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="auto">Auto</option>
                  <option value="ltr">LTR</option>
                  <option
                    value="rtl"
                    disabled={fontCapabilities?.rtl_supported === false}
                  >
                    RTL
                  </option>
                </select>
              </div>
            </div>
          </div>

          {/* Preview Toggle & Safety Notice */}
          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={showClientPreview}
                onChange={(e) => onToggleClientPreview(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
              />
              <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Show client-side replacement preview</span>
            </label>
            <p className="text-[10px] leading-relaxed text-slate-500">
              Client preview is approximate only. Actual PDF redaction, font
              embedding, and layout verification occur on the backend when you
              confirm.
            </p>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={allowMarginExpansion}
              onChange={(e) => onToggleAllowMarginExpansion(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>Allow expansion into clear adjacent margin</span>
          </label>

          <div>
            <label
              htmlFor="existing-output-name"
              className="block text-xs font-medium text-slate-700"
            >
              Output Filename (Optional)
            </label>
            <input
              id="existing-output-name"
              type="text"
              maxLength={200}
              value={outputFilename}
              onChange={(e) => onOutputFilenameChange(e.target.value)}
              placeholder="Leave blank for _edited.pdf"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Two-step Confirmation & Duplicate Submission Guard */}
          {!confirmMode ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={!canApply}
                onClick={() => setConfirmMode("replace")}
                className="flex-1"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Review &amp; Replace Text</span>
              </Button>
              {onDeleteExistingText && (
                <button
                  type="button"
                  disabled={!resolvedTarget || isResolvingTarget || isReplacing}
                  onClick={() => setConfirmMode("delete")}
                  className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                >
                  Delete Text
                </button>
              )}
            </div>
          ) : (
            <div
              data-testid="replace-confirmation-panel"
              className={`space-y-2.5 rounded-xl border p-3 text-xs ${
                confirmMode === "delete"
                  ? "border-rose-200 bg-rose-50/80"
                  : "border-violet-200 bg-violet-50/70"
              }`}
            >
              <p
                className={`flex items-start gap-1.5 font-semibold ${
                  confirmMode === "delete" ? "text-rose-950" : "text-violet-950"
                }`}
              >
                <ShieldCheck
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    confirmMode === "delete"
                      ? "text-rose-700"
                      : "text-violet-700"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {confirmMode === "delete"
                    ? "Confirm permanent PDF text deletion"
                    : "Confirm genuine PDF text redaction & replacement"}
                </span>
              </p>
              <p
                className={`text-[11px] ${
                  confirmMode === "delete" ? "text-rose-900" : "text-violet-900"
                }`}
              >
                {confirmMode === "delete"
                  ? `Selected text on page ${activePage} will be permanently redacted without replacement text and saved as a new PDF document.`
                  : `Original text on page ${activePage} will be permanently removed via PDF redaction and saved as a new PDF document. Your source file remains untouched.`}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant={confirmMode === "delete" ? "outline" : "primary"}
                  size="sm"
                  disabled={confirmMode === "delete" ? isReplacing : !canApply}
                  onClick={() => {
                    if (confirmMode === "delete") {
                      onDeleteExistingText?.();
                    } else {
                      onApplyReplacement();
                    }
                  }}
                  className={`flex-1 ${
                    confirmMode === "delete"
                      ? "border-rose-400 bg-rose-600 text-white hover:bg-rose-700"
                      : ""
                  }`}
                >
                  {isReplacing ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>
                        {confirmMode === "delete"
                          ? "Deleting..."
                          : "Replacing..."}
                      </span>
                    </>
                  ) : (
                    <span>
                      {confirmMode === "delete"
                        ? "Confirm Deletion"
                        : "Confirm Replacement"}
                    </span>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isReplacing}
                  onClick={() => setConfirmMode(null)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Backend Replacement Error */}
      {replaceError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
        >
          <p className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{replaceError}</span>
          </p>
        </div>
      )}

      {/* Replacement Success Summary + Download + Auto-Loaded Notice */}
      {replaceResult && (
        <div
          data-testid="existing-replace-success"
          role="status"
          className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs"
        >
          <div className="flex items-center gap-1.5 font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>Existing Text Replaced</span>
          </div>
          <p className="text-slate-700">{replaceResult.message}</p>
          <p className="truncate font-semibold text-slate-900" title={replaceResult.edited_filename}>
            Now viewing: {replaceResult.edited_filename}
          </p>
          {Array.isArray(replaceResult.warnings) &&
            replaceResult.warnings.length > 0 && (
              <ul className="space-y-0.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                {replaceResult.warnings.map((w, idx) => (
                  <li key={idx}>• {w}</li>
                ))}
              </ul>
            )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDownloadReplaced}
            disabled={isDownloadingReplaced}
            className="w-full"
          >
            {isDownloadingReplaced ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isDownloadingReplaced ? "Downloading..." : "Download Edited PDF"}
            </span>
          </Button>
        </div>
      )}
    </aside>
  );
}
