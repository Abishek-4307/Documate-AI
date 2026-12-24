import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Languages,
  Loader2,
  ScanText,
} from "lucide-react";
import { downloadDocument, generateTranslatedPdf } from "../services/api";
import Button from "./Button";
import CitedPagePreviewModal from "./CitedPagePreviewModal";

const COMPLETENESS_BADGES = {
  complete: {
    label: "Complete",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  partial: {
    label: "Partial / Warnings",
    classes: "border-amber-200 bg-amber-50 text-amber-800",
  },
  incomplete: {
    label: "Incomplete",
    classes: "border-rose-200 bg-rose-50 text-rose-800",
  },
};

function resolveDirAttr(direction) {
  if (direction === "rtl") return "rtl";
  if (direction === "mixed") return "auto";
  return "ltr";
}

function resolveExtractionLabel(source) {
  if (source === "ocr") return "OCR Text";
  if (source === "empty") return "Empty Page";
  return "Digital Text";
}

function buildAllTranslatedText(translation) {
  if (!translation?.pages?.length) return "";
  return translation.pages
    .filter((page) => Boolean(page.translated_text && page.translated_text.trim()))
    .map(
      (page) =>
        `--- Original Page ${page.page_number} ---\n${page.translated_text.trim()}`
    )
    .join("\n\n");
}

export default function SideBySideTranslationViewer({
  translation,
  isLoading = false,
  error = "",
  onInspectOriginalPage,
  showUncertainPhrases = true,
  showUntranslatedSegments = true,
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [mobileTab, setMobileTab] = useState("translated");
  const [showWarnings, setShowWarnings] = useState(false);
  const [copiedMode, setCopiedMode] = useState("");
  const [copyError, setCopyError] = useState("");
  const [downloadingFormat, setDownloadingFormat] = useState("");
  const [downloadStatus, setDownloadStatus] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [previewCitation, setPreviewCitation] = useState(null);

  const copyTimerRef = useRef(null);
  const originalScrollRef = useRef(null);
  const translatedScrollRef = useRef(null);

  const pages = translation?.pages || [];

  useEffect(() => {
    setCurrentIndex(0);
    setCopyError("");
    setDownloadStatus("");
    setDownloadError("");
    setShowWarnings(
      Boolean(
        translation?.completeness_warnings?.length ||
          translation?.completeness_status !== "complete"
      )
    );
  }, [translation]);

  useEffect(() => {
    if (originalScrollRef.current) originalScrollRef.current.scrollTop = 0;
    if (translatedScrollRef.current) translatedScrollRef.current.scrollTop = 0;
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const hasAnyTranslatedContent = useMemo(
    () => pages.some((page) => Boolean(page.translated_text && page.translated_text.trim())),
    [pages]
  );

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center shadow-2xs"
      >
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" aria-hidden="true" />
        <p className="mt-3 text-sm font-semibold text-slate-900">
          Translating document pages...
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Extracting text, verifying scripts, and aligning translated pages.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
      >
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
        <div>
          <p className="font-semibold">Translation unavailable</p>
          <p className="mt-1">{error}</p>
        </div>
      </div>
    );
  }

  if (!translation || pages.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
        <Languages className="mx-auto h-9 w-9 text-slate-400" aria-hidden="true" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900">
          No translation loaded yet
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Select a PDF and translate pages to compare original and translated text side by side.
        </p>
      </div>
    );
  }

  const safeIndex = Math.min(Math.max(0, currentIndex), pages.length - 1);
  const currentPage = pages[safeIndex];
  const canGoPrev = safeIndex > 0;
  const canGoNext = safeIndex < pages.length - 1;

  const sourcePrimary = translation.source_language?.detected_primary_language;
  const sourceLabel = sourcePrimary
    ? `${sourcePrimary.english_name} (${sourcePrimary.native_name})`
    : translation.source_language?.is_mixed_language
      ? "Mixed Languages"
      : "Auto-detected (Ambiguous)";
  const targetLang = translation.target_language;
  const targetLabel = targetLang
    ? `${targetLang.english_name} (${targetLang.native_name})`
    : "Target Language";

  const statusMeta =
    COMPLETENESS_BADGES[translation.completeness_status] || COMPLETENESS_BADGES.partial;

  const sourceDirAttr = resolveDirAttr(currentPage.source_direction || "ltr");
  const targetDirAttr = resolveDirAttr(
    currentPage.target_direction || (targetLang?.rtl ? "rtl" : "ltr")
  );

  function goToPageIndex(nextIdx) {
    if (nextIdx >= 0 && nextIdx < pages.length) {
      setCurrentIndex(nextIdx);
      setCopyError("");
    }
  }

  function handleRegionKeyDown(event) {
    const tag = event.target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      return;
    }
    if (event.key === "ArrowLeft" && canGoPrev) {
      event.preventDefault();
      goToPageIndex(safeIndex - 1);
    } else if (event.key === "ArrowRight" && canGoNext) {
      event.preventDefault();
      goToPageIndex(safeIndex + 1);
    }
  }

  async function copyText(mode, textValue) {
    if (!textValue || !textValue.trim()) return;
    setCopyError("");
    try {
      await navigator.clipboard.writeText(textValue);
      setCopiedMode(mode);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedMode(""), 2000);
    } catch {
      setCopyError("Clipboard copy is unavailable in this browser context.");
    }
  }

  async function handleDownloadPdf(outputFormat) {
    if (downloadingFormat || !hasAnyTranslatedContent) return;
    setDownloadingFormat(outputFormat);
    setDownloadStatus("");
    setDownloadError("");
    try {
      const generated = await generateTranslatedPdf({
        translation,
        output_format: outputFormat,
      });
      await downloadDocument(
        generated.document.id,
        generated.document.original_filename
      );
      setDownloadStatus(
        `Saved to My Documents and downloaded "${generated.document.original_filename}".`
      );
    } catch (err) {
      setDownloadError(
        err?.message || "Unable to generate or download the translated PDF."
      );
    } finally {
      setDownloadingFormat("");
    }
  }

  function handleInspectPage() {
    const citation = {
      document_id: translation.document_id,
      document_filename: translation.document_filename,
      page_number: currentPage.page_number,
      source_type: currentPage.extraction_source === "ocr" ? "ocr" : "digital_text",
      excerpt:
        currentPage.original_text?.slice(0, 260) ||
        `Original Page ${currentPage.page_number}`,
    };
    if (onInspectOriginalPage) {
      onInspectOriginalPage(citation);
    } else {
      setPreviewCitation(citation);
    }
  }

  const allTranslatedText = buildAllTranslatedText(translation);
  const pageHasTranslation = Boolean(
    currentPage.translated_text && currentPage.translated_text.trim()
  );
  const pageHasOriginal = Boolean(
    currentPage.original_text && currentPage.original_text.trim()
  );
  const visibleUncertainPhrases = showUncertainPhrases
    ? translation.uncertain_phrases || []
    : [];
  const visibleUntranslatedSegments = showUntranslatedSegments
    ? translation.untranslated_segments || []
    : [];
  const ocrPagesCount = translation.metadata?.ocr_pages_count || 0;
  const totalWarningsCount =
    (translation.completeness_warnings?.length || 0) +
    visibleUncertainPhrases.length +
    visibleUntranslatedSegments.length +
    (ocrPagesCount > 0 ? 1 : 0);

  return (
    <section
      aria-label="Side-by-Side Translation Workspace"
      tabIndex={0}
      onKeyDown={handleRegionKeyDown}
      className="space-y-4 focus:outline-none"
    >
      {/* Summary & Action Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-slate-900">
                {translation.document_filename}
              </h2>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.classes}`}
              >
                {statusMeta.label}
              </span>
              {translation.source_language?.is_mixed_language && (
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">
                  Mixed Script
                </span>
              )}
              {translation.source_language?.ambiguous && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  Source Uncertain
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>
                <strong className="text-slate-800">From:</strong> {sourceLabel}
              </span>
              <span>
                <strong className="text-slate-800">To:</strong> {targetLabel}
                {targetLang?.rtl ? " (RTL)" : ""}
              </span>
              <span>
                <strong className="text-slate-800">Translated Pages:</strong>{" "}
                {translation.translated_page_count} / {translation.total_document_pages}
              </span>
              <span>
                <strong className="text-slate-800">Tone:</strong> {translation.tone}
              </span>
              {translation.metadata && (
                <span>
                  <strong className="text-slate-800">Extraction:</strong>{" "}
                  {translation.metadata.digital_pages_count} digital,{" "}
                  {translation.metadata.ocr_pages_count} OCR
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!pageHasTranslation}
              onClick={() => copyText("page", currentPage.translated_text)}
            >
              {copiedMode === "page" ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedMode === "page" ? "Copied Page" : "Copy Page"}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasAnyTranslatedContent}
              onClick={() => copyText("all", allTranslatedText)}
            >
              {copiedMode === "all" ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedMode === "all" ? "Copied All" : "Copy All"}</span>
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={Boolean(downloadingFormat) || !hasAnyTranslatedContent}
              onClick={() => handleDownloadPdf("translated_only")}
            >
              {downloadingFormat === "translated_only" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {downloadingFormat === "translated_only"
                  ? "Generating PDF..."
                  : "Download Translated PDF"}
              </span>
            </Button>

            <Button
              type="button"
              variant="violet"
              size="sm"
              disabled={Boolean(downloadingFormat) || !hasAnyTranslatedContent}
              onClick={() => handleDownloadPdf("bilingual")}
            >
              {downloadingFormat === "bilingual" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {downloadingFormat === "bilingual"
                  ? "Generating Bilingual..."
                  : "Download Bilingual PDF"}
              </span>
            </Button>
          </div>
        </div>

        {(copyError || downloadError) && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{copyError || downloadError}</span>
          </div>
        )}

        {downloadStatus && (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{downloadStatus}</span>
          </div>
        )}

        {totalWarningsCount > 0 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70">
            <button
              type="button"
              onClick={() => setShowWarnings((prev) => !prev)}
              aria-expanded={showWarnings}
              className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs font-semibold text-amber-900"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  Quality & Completeness Notes ({totalWarningsCount})
                </span>
              </span>
              {showWarnings ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showWarnings && (
              <div className="space-y-2 border-t border-amber-200 px-3.5 py-3 text-xs text-amber-900">
                {ocrPagesCount > 0 && (
                  <p className="rounded-lg border border-amber-200/80 bg-white/70 px-2.5 py-1.5 font-medium">
                    OCR Notice: {ocrPagesCount} page(s) were extracted via OCR (code:{" "}
                    {translation.metadata?.ocr_language_used || "eng"}). Verify scanned numbers and proper names against the original PDF page.
                  </p>
                )}
                {translation.completeness_warnings?.length > 0 && (
                  <ul className="list-disc space-y-1 pl-4">
                    {translation.completeness_warnings.map((warn, idx) => (
                      <li key={`global-warn-${idx}`}>{warn}</li>
                    ))}
                  </ul>
                )}
                {visibleUncertainPhrases.length > 0 && (
                  <div>
                    <p className="font-semibold">
                      Uncertain Phrases ({visibleUncertainPhrases.length}):
                    </p>
                    <ul className="mt-1 space-y-1">
                      {visibleUncertainPhrases.map((item, idx) => (
                        <li key={`uncertain-${idx}`}>
                          <span className="font-medium">p.{item.page_number}:</span>{" "}
                          &ldquo;{item.source_phrase}&rdquo; → &ldquo;
                          {item.rendered_translation}&rdquo; ({item.reason})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {visibleUntranslatedSegments.length > 0 && (
                  <div>
                    <p className="font-semibold">
                      Untranslated / Preserved Segments (
                      {visibleUntranslatedSegments.length}):
                    </p>
                    <ul className="mt-1 space-y-1">
                      {visibleUntranslatedSegments.map((item, idx) => (
                        <li key={`untrans-${idx}`}>
                          <span className="font-medium">p.{item.page_number}:</span>{" "}
                          {item.text} ({item.reason})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Synchronized Page Navigator + Mobile Panel Switcher */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Previous page"
            disabled={!canGoPrev}
            onClick={() => goToPageIndex(safeIndex - 1)}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>Previous</span>
          </Button>

          <label htmlFor="translation-page-select" className="sr-only">
            Jump to translated page
          </label>
          <select
            id="translation-page-select"
            aria-label="Jump to translated page"
            value={safeIndex}
            onChange={(event) => goToPageIndex(Number(event.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
          >
            {pages.map((page, idx) => (
              <option key={`opt-page-${page.page_number}`} value={idx}>
                Original Page {page.page_number}
                {!page.translated_text?.trim() ? " (No translation)" : ""}
              </option>
            ))}
          </select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Next page"
            disabled={!canGoNext}
            onClick={() => goToPageIndex(safeIndex + 1)}
          >
            <span>Next</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>

          <span className="text-xs font-medium text-slate-600">
            Showing {safeIndex + 1} of {pages.length} selected page
            {pages.length === 1 ? "" : "s"} (Original Page {currentPage.page_number})
          </span>
        </div>

        {/* Mobile Tab Switcher */}
        <div
          role="tablist"
          aria-label="Switch reading pane on mobile"
          className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 md:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "original"}
            onClick={() => setMobileTab("original")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              mobileTab === "original"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Original
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "translated"}
            onClick={() => setMobileTab("translated")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              mobileTab === "translated"
                ? "bg-white text-blue-700 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Translation
          </button>
        </div>
      </div>

      {/* Synchronized Side-by-Side Panels */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Original Panel */}
        <article
          aria-label={`Original Page ${currentPage.page_number}`}
          className={`flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs ${
            mobileTab === "original" ? "flex" : "hidden md:flex"
          }`}
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-slate-600" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900">
                Original — Page {currentPage.page_number}
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {currentPage.extraction_source === "ocr" && (
                  <ScanText className="h-3 w-3 text-violet-600" aria-hidden="true" />
                )}
                {resolveExtractionLabel(currentPage.extraction_source)}
              </span>
            </div>

            <button
              type="button"
              onClick={handleInspectPage}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-700"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View PDF Page</span>
            </button>
          </header>

          <div
            ref={originalScrollRef}
            data-testid="original-text-panel"
            dir={sourceDirAttr}
            className={`max-h-[34rem] min-h-[16rem] overflow-x-hidden overflow-y-auto p-5 text-sm leading-relaxed text-slate-800 ${
              sourceDirAttr === "rtl" ? "text-right" : "text-left"
            }`}
          >
            {pageHasOriginal ? (
              <div className="break-words whitespace-pre-wrap">
                {currentPage.original_text}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                No extractable original text found on Page {currentPage.page_number}.
              </p>
            )}
          </div>
        </article>

        {/* Translated Panel */}
        <article
          aria-label={`Translated Page ${currentPage.page_number}`}
          className={`flex flex-col overflow-hidden rounded-2xl border border-blue-200/80 bg-white shadow-2xs ${
            mobileTab === "translated" ? "flex" : "hidden md:flex"
          }`}
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50/50 px-4 py-3">
            <div className="flex items-center gap-2">
              <Languages className="h-4 w-4 text-blue-600" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900">
                Translated — Page {currentPage.page_number}
              </h3>
              <span className="rounded-full border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                {(currentPage.target_direction || (targetLang?.rtl ? "rtl" : "ltr")).toUpperCase()}
              </span>
            </div>

            {currentPage.potentially_incomplete && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                Review Recommended
              </span>
            )}
          </header>

          <div
            ref={translatedScrollRef}
            data-testid="translated-text-panel"
            dir={targetDirAttr}
            lang={targetLang?.bcp47_tag || targetLang?.code}
            className={`max-h-[34rem] min-h-[16rem] overflow-x-hidden overflow-y-auto p-5 text-sm leading-relaxed text-slate-900 ${
              targetDirAttr === "rtl" ? "text-right" : "text-left"
            }`}
          >
            {pageHasTranslation ? (
              <div className="break-words whitespace-pre-wrap">
                {currentPage.translated_text}
              </div>
            ) : (
              <div
                role="status"
                className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-4 py-6 text-center text-xs text-amber-900"
              >
                No translated text is available for Original Page{" "}
                {currentPage.page_number}.
              </div>
            )}

            {currentPage.warnings?.length > 0 && (
              <div
                dir="ltr"
                className="mt-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-left text-xs text-amber-900"
              >
                <p className="font-semibold">Page {currentPage.page_number} Notices:</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {currentPage.warnings.map((w, idx) => (
                    <li key={`page-warn-${idx}`}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </article>
      </div>

      {!onInspectOriginalPage && (
        <CitedPagePreviewModal
          citation={previewCitation}
          onClose={() => setPreviewCitation(null)}
        />
      )}
    </section>
  );
}
