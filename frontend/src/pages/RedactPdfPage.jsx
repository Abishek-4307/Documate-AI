import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Loader2,
  MousePointer,
  Plus,
  Square,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PdfEditorCanvas from "../components/PdfEditorCanvas";
import {
  getEditingDocumentMetadata,
  getEditingPagePreview,
  redactPdf,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const MAX_REDACTION_BOXES = 200;
const MAX_SEARCH_TERMS = 50;
const MAX_TERM_LENGTH = 200;
const MAX_REPLACEMENT_LENGTH = 64;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

const IMAGE_MODES = [
  {
    id: "remove",
    label: "Remove intersecting images",
    description: "Completely remove image objects overlapping a redaction area.",
  },
  {
    id: "pixels",
    label: "Pixelate overlapping pixels",
    description: "Overwrite only the image pixels inside the redaction box.",
  },
  {
    id: "none",
    label: "Leave images untouched",
    description: "Redact text and vector graphics while preserving underlying images.",
  },
];

export default function RedactPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState("");

  const [activePage, setActivePage] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [canvasTool, setCanvasTool] = useState("rect");
  const [selectedBoxId, setSelectedBoxId] = useState(null);

  const [previewUrls, setPreviewUrls] = useState({});
  const [loadingPreviewPage, setLoadingPreviewPage] = useState(null);
  const [previewError, setPreviewError] = useState("");
  const createdUrlsRef = useRef([]);
  const previewCacheRef = useRef({});

  // Redaction targets
  const [redactionBoxes, setRedactionBoxes] = useState([]);
  const [termInput, setTermInput] = useState("");
  const [searchTerms, setSearchTerms] = useState([]);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);

  // Redaction options
  const [fillColor, setFillColor] = useState("#000000");
  const [replacementText, setReplacementText] = useState("");
  const [imageRedactionMode, setImageRedactionMode] = useState("remove");
  const [cleanMetadata, setCleanMetadata] = useState(false);
  const [outputFilename, setOutputFilename] = useState("");
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const revokeAllUrls = useCallback(() => {
    createdUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    });
    createdUrlsRef.current = [];
    previewCacheRef.current = {};
    setPreviewUrls({});
  }, []);

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  const loadDocumentPreviewMeta = useCallback(
    async (doc) => {
      revokeAllUrls();
      setMetadata(null);
      setMetaError("");
      setPreviewError("");
      setActivePage(1);
      setRedactionBoxes([]);
      setSelectedBoxId(null);
      setIsLoadingMeta(true);

      try {
        const meta = await getEditingDocumentMetadata(doc.id);
        setMetadata(meta);
      } catch (err) {
        setMetaError(
          err.message || "Unable to load page geometry and preview metadata."
        );
      } finally {
        setIsLoadingMeta(false);
      }
    },
    [revokeAllUrls]
  );

  const fetchPreviewForPage = useCallback(async (docId, pageNum) => {
    if (previewCacheRef.current[pageNum]) {
      setPreviewError("");
      return;
    }
    setLoadingPreviewPage(pageNum);
    setPreviewError("");
    try {
      const blob = await getEditingPagePreview(docId, {
        pageNumber: pageNum,
        dpi: 150,
      });
      const url = URL.createObjectURL(blob);
      createdUrlsRef.current.push(url);
      previewCacheRef.current[pageNum] = url;
      setPreviewUrls((prev) => ({ ...prev, [pageNum]: url }));
    } catch (err) {
      setPreviewError(
        err.message || `Unable to render preview for page ${pageNum}.`
      );
    } finally {
      setLoadingPreviewPage((curr) => (curr === pageNum ? null : curr));
    }
  }, []);

  useEffect(() => {
    if (!selectedDoc || !metadata) return;
    fetchPreviewForPage(selectedDoc.id, activePage);
  }, [selectedDoc, metadata, activePage, fetchPreviewForPage]);

  async function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setConfirmPermanent(false);
    await loadDocumentPreviewMeta(doc);
  }

  function handleAddOperation(op) {
    setError("");
    setResult(null);
    setRedactionBoxes((prev) => {
      if (prev.length >= MAX_REDACTION_BOXES) {
        setError(`Maximum of ${MAX_REDACTION_BOXES} redaction boxes allowed.`);
        return prev;
      }
      return [
        ...prev,
        {
          ...op,
          type: "rect",
          color: "#ef4444",
          fill_color: fillColor,
          stroke_width: 1.5,
          opacity: 0.72,
        },
      ];
    });
  }

  function handleUpdateOperation(updated) {
    setRedactionBoxes((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }

  function handleRemoveBox(boxId) {
    setRedactionBoxes((prev) => prev.filter((item) => item.id !== boxId));
    if (selectedBoxId === boxId) {
      setSelectedBoxId(null);
    }
  }

  function handleAddSearchTerm() {
    const trimmed = termInput.trim();
    if (!trimmed) {
      setError("Enter a non-empty search term before adding.");
      return;
    }
    if (trimmed.length > MAX_TERM_LENGTH) {
      setError(`Search terms must be at most ${MAX_TERM_LENGTH} characters.`);
      return;
    }
    if (searchTerms.length >= MAX_SEARCH_TERMS) {
      setError(`Maximum of ${MAX_SEARCH_TERMS} search terms allowed.`);
      return;
    }
    if (searchTerms.includes(trimmed)) {
      setTermInput("");
      return;
    }
    setError("");
    setSearchTerms((prev) => [...prev, trimmed]);
    setTermInput("");
  }

  function handleRemoveSearchTerm(term) {
    setSearchTerms((prev) => prev.filter((item) => item !== term));
  }

  function collectEffectiveTerms() {
    const pending = termInput.trim();
    if (!pending) return searchTerms;
    if (searchTerms.includes(pending)) return searchTerms;
    return [...searchTerms, pending];
  }

  function validateForm(effectiveTerms) {
    if (!selectedDoc) {
      return "Please select a PDF document first.";
    }
    if (redactionBoxes.length === 0 && effectiveTerms.length === 0) {
      return "Add at least one redaction rectangle or text search term.";
    }
    if (redactionBoxes.length > MAX_REDACTION_BOXES) {
      return `At most ${MAX_REDACTION_BOXES} redaction boxes are allowed.`;
    }
    if (effectiveTerms.length > MAX_SEARCH_TERMS) {
      return `At most ${MAX_SEARCH_TERMS} search terms are allowed.`;
    }
    for (const term of effectiveTerms) {
      if (term.length > MAX_TERM_LENGTH) {
        return `Each search term must be at most ${MAX_TERM_LENGTH} characters.`;
      }
    }
    if (!HEX_COLOR_RE.test(fillColor)) {
      return "Fill color must be a valid 6-digit hex color (e.g. #000000).";
    }
    if (replacementText) {
      if (CONTROL_CHARS_RE.test(replacementText)) {
        return "Replacement label contains unsupported control characters.";
      }
      if (replacementText.trim().length > MAX_REPLACEMENT_LENGTH) {
        return `Replacement label must be at most ${MAX_REPLACEMENT_LENGTH} characters.`;
      }
    }
    if (!confirmPermanent) {
      return "Confirm permanent redaction before applying changes.";
    }
    return "";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;

    const effectiveTerms = collectEffectiveTerms();
    const validationError = validateForm(effectiveTerms);
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    setError("");
    setResult(null);

    const payload = {
      document_id: selectedDoc.id,
      rectangles: redactionBoxes.map((box) => ({
        page_number: box.page_number,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      })),
      search_terms: effectiveTerms,
      case_sensitive: caseSensitive,
      whole_word: wholeWord,
      fill_color: fillColor.toLowerCase(),
      replacement_text: replacementText.trim() ? replacementText.trim() : null,
      image_redaction_mode: imageRedactionMode,
      clean_metadata: cleanMetadata,
      output_filename: outputFilename.trim() ? outputFilename.trim() : null,
    };

    try {
      const response = await redactPdf(payload);
      setResult(response);
      setConfirmPermanent(false);
    } catch (err) {
      setError(err.message || "Unable to apply permanent redactions.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const currentPageMeta = useMemo(() => {
    if (!metadata?.pages) return null;
    return (
      metadata.pages.find((p) => p.page_number === activePage) ||
      metadata.pages[0] ||
      null
    );
  }, [metadata, activePage]);

  const currentPageBoxes = useMemo(
    () => redactionBoxes.filter((box) => box.page_number === activePage),
    [redactionBoxes, activePage]
  );

  const canvasToolStyle = useMemo(
    () => ({
      color: "#ef4444",
      fillColor,
      useFill: true,
      strokeWidth: 1.5,
      opacity: 0.72,
    }),
    [fillColor]
  );

  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.redacted_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="Redact PDF"
        description="Permanently remove confidential text, selected page regions, and intersecting images into a new PDF document."
        backTo="/tools"
        icon={<EyeOff className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 space-y-6">
            {/* Security Notice Banner */}
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-xs leading-relaxed text-amber-950">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold">
                  Permanent Content Removal Notice
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>
                    Redaction permanently removes underlying PDF text, graphics,
                    and targeted image data in the output file—it does not simply
                    draw a cover box.
                  </li>
                  <li>
                    A <strong>new redacted PDF</strong> is generated; your
                    original document remains unchanged.
                  </li>
                  <li>
                    Text-search redaction matches embedded PDF text only. Scanned
                    or image-only text without OCR may not match search terms
                    and should be covered using visual rectangle boxes.
                  </li>
                  <li>
                    Always download and inspect the generated PDF before sharing
                    it externally.
                  </li>
                </ul>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left Column: Page Preview & Visual Box Selection */}
              <div className="space-y-4 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={canvasTool === "rect" ? "primary" : "outline"}
                      onClick={() => setCanvasTool("rect")}
                    >
                      <Square className="h-4 w-4" aria-hidden="true" />
                      <span>Draw Box</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={canvasTool === "select" ? "primary" : "outline"}
                      onClick={() => setCanvasTool("select")}
                    >
                      <MousePointer className="h-4 w-4" aria-hidden="true" />
                      <span>Select / Move</span>
                    </Button>
                    {selectedBoxId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleRemoveBox(selectedBoxId)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Remove Selected</span>
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Zoom out preview"
                      onClick={() =>
                        setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="min-w-[3.2rem] text-center text-xs font-semibold text-slate-700">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      aria-label="Zoom in preview"
                      onClick={() =>
                        setZoom((z) => Math.min(2.0, Number((z + 0.2).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {metadata && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={activePage <= 1}
                        onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                        aria-label="Previous page"
                        className="rounded-md border border-slate-200 p-1 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="font-semibold text-slate-800">
                        Page {activePage} of {metadata.page_count}
                      </span>
                      <button
                        type="button"
                        disabled={activePage >= metadata.page_count}
                        onClick={() =>
                          setActivePage((p) =>
                            Math.min(metadata.page_count, p + 1)
                          )
                        }
                        aria-label="Next page"
                        className="rounded-md border border-slate-200 p-1 disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {currentPageMeta && (
                      <span>
                        {Math.round(currentPageMeta.width_pt)} ×{" "}
                        {Math.round(currentPageMeta.height_pt)} pt • Rotation{" "}
                        {currentPageMeta.rotation}°
                      </span>
                    )}
                  </div>
                )}

                {isLoadingMeta ? (
                  <div className="flex min-h-[360px] flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 text-sm text-slate-600">
                    <Loader2
                      className="h-6 w-6 animate-spin text-blue-600"
                      aria-hidden="true"
                    />
                    <span>Loading PDF pages for redaction preview...</span>
                  </div>
                ) : metaError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
                  >
                    <AlertCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                      aria-hidden="true"
                    />
                    <span>{metaError}</span>
                  </div>
                ) : currentPageMeta ? (
                  <PdfEditorCanvas
                    pageMeta={currentPageMeta}
                    previewUrl={previewUrls[activePage]}
                    isLoadingPreview={loadingPreviewPage === activePage}
                    previewError={previewError}
                    onRetryPreview={() =>
                      fetchPreviewForPage(selectedDoc.id, activePage)
                    }
                    zoom={zoom}
                    activeTool={canvasTool}
                    toolStyle={canvasToolStyle}
                    operations={currentPageBoxes}
                    selectedId={selectedBoxId}
                    onSelectOperation={setSelectedBoxId}
                    onAddOperation={handleAddOperation}
                    onUpdateOperation={handleUpdateOperation}
                    onUpdateOperationTransient={handleUpdateOperation}
                  />
                ) : null}
              </div>

              {/* Right Column: Search Terms, Queued Regions, Options, Submit */}
              <form
                onSubmit={handleSubmit}
                noValidate
                className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5"
              >
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Redaction Targets ({selectedDoc.original_filename})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatFileSize(selectedDoc.file_size)} •{" "}
                    {selectedDoc.page_count}{" "}
                    {selectedDoc.page_count === 1 ? "page" : "pages"}
                  </p>
                </div>

                {/* Text Search Redaction */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <label
                    htmlFor="redact-search-term"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Text Search Redaction
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="redact-search-term"
                      type="text"
                      maxLength={MAX_TERM_LENGTH}
                      value={termInput}
                      onChange={(event) => setTermInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleAddSearchTerm();
                        }
                      }}
                      placeholder="e.g. SSN-123-45-6789 or Confidential"
                      disabled={isSubmitting}
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddSearchTerm}
                      disabled={isSubmitting}
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add</span>
                    </Button>
                  </div>

                  {searchTerms.length > 0 && (
                    <ul className="flex flex-wrap gap-2">
                      {searchTerms.map((term) => (
                        <li
                          key={term}
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-800"
                        >
                          <span className="max-w-[180px] truncate">{term}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSearchTerm(term)}
                            aria-label={`Remove term ${term}`}
                            className="rounded-full p-0.5 text-slate-400 hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={caseSensitive}
                        onChange={(event) =>
                          setCaseSensitive(event.target.checked)
                        }
                        disabled={isSubmitting}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Case-sensitive</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={wholeWord}
                        onChange={(event) => setWholeWord(event.target.checked)}
                        disabled={isSubmitting}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Whole words only</span>
                    </label>
                  </div>
                </div>

                {/* Selected Visual Rectangles Summary */}
                <div className="space-y-2 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-medium text-slate-800">
                      Selected Redaction Regions ({redactionBoxes.length})
                    </h3>
                    {redactionBoxes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRedactionBoxes([]);
                          setSelectedBoxId(null);
                        }}
                        className="text-xs font-medium text-rose-600 hover:underline"
                      >
                        Clear all boxes
                      </button>
                    )}
                  </div>

                  {redactionBoxes.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Draw boxes directly on the page preview, or rely on text
                      search terms above.
                    </p>
                  ) : (
                    <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                      {redactionBoxes.map((box, index) => (
                        <li
                          key={box.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
                        >
                          <span>
                            #{index + 1} • Page {box.page_number} (
                            {Math.round(box.x * 100)}%, {Math.round(box.y * 100)}
                            % • {Math.round(box.width * 100)}%×
                            {Math.round(box.height * 100)}%)
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove redaction region ${index + 1}`}
                            onClick={() => handleRemoveBox(box.id)}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Redaction Appearance & Handling Options */}
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="redact-fill-color"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Fill Color
                      </label>
                      <div className="mt-1 flex items-center gap-2">
                        <input
                          id="redact-fill-color"
                          type="color"
                          value={HEX_COLOR_RE.test(fillColor) ? fillColor : "#000000"}
                          onChange={(event) => setFillColor(event.target.value)}
                          disabled={isSubmitting}
                          className="h-9 w-12 cursor-pointer rounded-lg border border-slate-300 bg-white p-1"
                        />
                        <input
                          type="text"
                          aria-label="Fill color hex"
                          value={fillColor}
                          onChange={(event) => setFillColor(event.target.value)}
                          maxLength={7}
                          disabled={isSubmitting}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="redact-replacement-text"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Replacement Label{" "}
                        <span className="text-slate-400">(optional)</span>
                      </label>
                      <input
                        id="redact-replacement-text"
                        type="text"
                        maxLength={MAX_REPLACEMENT_LENGTH}
                        value={replacementText}
                        onChange={(event) =>
                          setReplacementText(event.target.value)
                        }
                        placeholder="e.g. REDACTED"
                        disabled={isSubmitting}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="redact-image-mode"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Image Handling Mode
                    </label>
                    <select
                      id="redact-image-mode"
                      value={imageRedactionMode}
                      onChange={(event) =>
                        setImageRedactionMode(event.target.value)
                      }
                      disabled={isSubmitting}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      {IMAGE_MODES.map((mode) => (
                        <option key={mode.id} value={mode.id}>
                          {mode.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={cleanMetadata}
                      onChange={(event) =>
                        setCleanMetadata(event.target.checked)
                      }
                      disabled={isSubmitting}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Clean document Info &amp; XMP metadata</span>
                  </label>

                  <div>
                    <label
                      htmlFor="redact-output-filename"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Output Filename{" "}
                      <span className="text-slate-400">(optional)</span>
                    </label>
                    <input
                      id="redact-output-filename"
                      type="text"
                      maxLength={255}
                      value={outputFilename}
                      onChange={(event) =>
                        setOutputFilename(event.target.value)
                      }
                      placeholder="e.g. document_redacted.pdf"
                      disabled={isSubmitting}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs font-medium text-rose-950">
                  <input
                    type="checkbox"
                    checked={confirmPermanent}
                    onChange={(event) =>
                      setConfirmPermanent(event.target.checked)
                    }
                    disabled={isSubmitting}
                    className="mt-0.5 h-4 w-4 rounded border-rose-400 text-rose-600"
                  />
                  <span>
                    I confirm permanently redacting the selected content into a
                    new PDF and will inspect the output before sharing.
                  </span>
                </label>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
                  >
                    <AlertCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                      aria-hidden="true"
                    />
                    <span>{error}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Applying Permanent Redaction...</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                      <span>Apply Permanent Redaction</span>
                    </>
                  )}
                </Button>
              </form>
            </div>
          </div>
        )}

        {result && resultDoc && (
          <div className="mt-6 space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 text-xs sm:grid-cols-4">
              <div>
                <span className="text-slate-500">Rectangles Applied</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.rectangles_applied}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Text Matches Found</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.text_matches_found}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Pages Modified</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.pages_modified}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Image Removal</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.images_removed ? "Enabled" : "Off"}
                </p>
              </div>
            </div>

            <OrganizationResultCard
              title="Redacted PDF Ready"
              documents={[resultDoc]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
