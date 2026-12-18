import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Eraser,
  FilePenLine,
  FolderOpen,
  Highlighter,
  Info,
  Loader2,
  Maximize2,
  Minus,
  MousePointer,
  PenTool,
  Redo2,
  Save,
  Square,
  SquarePen,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import PdfEditorCanvas from "../components/PdfEditorCanvas";
import {
  applyPdfEdits,
  downloadDocument,
  getEditingDocumentMetadata,
  getEditingPagePreview,
} from "../services/api";
import { buildApplyEditsPayload, MAX_OPERATIONS } from "../utils/editorGeometry";
import { formatFileSize } from "../utils/fileValidation";

const EDITOR_TOOLS = [
  { id: "select", label: "Select", icon: MousePointer },
  { id: "text", label: "Text", icon: Type },
  { id: "textbox", label: "Text Box", icon: SquarePen },
  { id: "highlight", label: "Highlight", icon: Highlighter },
  { id: "rect", label: "Rectangle", icon: Square },
  { id: "circle", label: "Circle", icon: Circle },
  { id: "line", label: "Line", icon: Minus },
  { id: "freehand", label: "Freehand", icon: PenTool },
];

const INITIAL_STYLE = {
  text: "Annotation text",
  fontSize: 16,
  color: "#1e293b",
  highlightColor: "#fde047",
  fillColor: "#dbeafe",
  useFill: false,
  borderColor: "#2563eb",
  useBorder: true,
  borderWidth: 1.5,
  strokeWidth: 2.5,
  opacity: 0.9,
  align: "left",
};

export default function EditPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [showDocPicker, setShowDocPicker] = useState(true);
  const [metadata, setMetadata] = useState(null);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState("");

  const [activePage, setActivePage] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [activeTool, setActiveTool] = useState("text");
  const [toolStyle, setToolStyle] = useState(INITIAL_STYLE);

  // Lazy preview & thumbnail URL caches
  const [previewUrls, setPreviewUrls] = useState({});
  const [thumbnailUrls, setThumbnailUrls] = useState({});
  const [loadingPreviewPage, setLoadingPreviewPage] = useState(null);
  const [previewError, setPreviewError] = useState("");

  // Track created blob URLs for deterministic cleanup
  const createdUrlsRef = useRef([]);
  const previewCacheRef = useRef({});
  const thumbCacheRef = useRef({});

  // Undo / redo history of overlay operations across all pages
  const [history, setHistory] = useState({
    past: [],
    present: [],
    future: [],
  });
  const [selectedId, setSelectedId] = useState(null);

  const [outputFilename, setOutputFilename] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveResult, setSaveResult] = useState(null);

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
    thumbCacheRef.current = {};
    setPreviewUrls({});
    setThumbnailUrls({});
  }, []);

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  const loadMetadataForDoc = useCallback(
    async (doc) => {
      if (!doc) return;
      revokeAllUrls();
      setMetadata(null);
      setMetaError("");
      setPreviewError("");
      setSaveError("");
      setSaveResult(null);
      setHistory({ past: [], present: [], future: [] });
      setSelectedId(null);
      setActivePage(1);
      setIsLoadingMeta(true);

      try {
        const meta = await getEditingDocumentMetadata(doc.id);
        setMetadata(meta);
        setShowDocPicker(false);
      } catch (err) {
        setMetaError(err.message || "Unable to load PDF metadata for editing.");
      } finally {
        setIsLoadingMeta(false);
      }
    },
    [revokeAllUrls]
  );

  const fetchPreviewForPage = useCallback(
    async (docId, pageNum) => {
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
        setPreviewError(err.message || `Unable to render preview for page ${pageNum}.`);
      } finally {
        setLoadingPreviewPage((curr) => (curr === pageNum ? null : curr));
      }
    },
    []
  );

  // Fetch active page preview & adjacent thumbnails lazily
  useEffect(() => {
    if (!selectedDoc || !metadata) return;
    let cancelled = false;

    fetchPreviewForPage(selectedDoc.id, activePage);

    const minThumb = Math.max(1, activePage - 2);
    const maxThumb = Math.min(metadata.page_count, activePage + 2);
    const pagesToThumb = [];
    for (let p = minThumb; p <= maxThumb; p += 1) {
      if (!thumbCacheRef.current[p]) {
        pagesToThumb.push(p);
      }
    }

    if (pagesToThumb.length > 0) {
      Promise.allSettled(
        pagesToThumb.map(async (p) => {
          const blob = await getEditingPagePreview(selectedDoc.id, {
            pageNumber: p,
            dpi: 72,
          });
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          createdUrlsRef.current.push(url);
          thumbCacheRef.current[p] = url;
          setThumbnailUrls((prev) => ({ ...prev, [p]: url }));
        })
      );
    }

    return () => {
      cancelled = true;
    };
  }, [selectedDoc, metadata, activePage, fetchPreviewForPage]);

  function commitOperations(nextPresent) {
    setHistory((prev) => ({
      past: [...prev.past, prev.present],
      present: nextPresent,
      future: [],
    }));
    setSaveResult(null);
    setSaveError("");
  }

  function handleAddOperation(newOp) {
    if (history.present.length >= MAX_OPERATIONS) {
      setSaveError(`Maximum limit of ${MAX_OPERATIONS} operations reached.`);
      return;
    }
    commitOperations([...history.present, newOp]);
    setSelectedId(newOp.id);
  }

  function handleUpdateOperationTransient(updatedOp) {
    setHistory((prev) => ({
      ...prev,
      present: prev.present.map((op) =>
        op.id === updatedOp.id ? updatedOp : op
      ),
    }));
  }

  function handleUpdateOperation(originOp, finalOp) {
    setHistory((prev) => ({
      past: [
        ...prev.past,
        prev.present.map((op) => (op.id === originOp.id ? originOp : op)),
      ],
      present: prev.present.map((op) => (op.id === finalOp.id ? finalOp : op)),
      future: [],
    }));
    setSaveResult(null);
  }

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitOperations(history.present.filter((op) => op.id !== selectedId));
    setSelectedId(null);
  }, [history.present, selectedId]);

  function handleClearCurrentPage() {
    const remaining = history.present.filter(
      (op) => op.page_number !== activePage
    );
    if (remaining.length === history.present.length) return;
    commitOperations(remaining);
    setSelectedId(null);
  }

  function handleUndo() {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
    setSelectedId(null);
  }

  function handleRedo() {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
    setSelectedId(null);
  }

  useEffect(() => {
    function onKeyDown(event) {
      const tag = event.target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        handleDeleteSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, handleDeleteSelected]);

  const currentPageMeta = useMemo(() => {
    if (!metadata?.pages) return null;
    return (
      metadata.pages.find((p) => p.page_number === activePage) ||
      metadata.pages[0] ||
      null
    );
  }, [metadata, activePage]);

  const currentPageOps = useMemo(
    () => history.present.filter((op) => op.page_number === activePage),
    [history.present, activePage]
  );

  const selectedOp = useMemo(
    () => history.present.find((op) => op.id === selectedId) || null,
    [history.present, selectedId]
  );

  function updateSelectedOpField(patch) {
    if (!selectedOp) return;
    commitOperations(
      history.present.map((op) =>
        op.id === selectedOp.id ? { ...op, ...patch } : op
      )
    );
  }

  async function handleSave() {
    if (!selectedDoc || history.present.length === 0 || isSaving) return;

    setIsSaving(true);
    setSaveError("");
    setSaveResult(null);
    try {
      const payload = buildApplyEditsPayload(
        selectedDoc.id,
        history.present,
        outputFilename
      );
      const response = await applyPdfEdits(payload);
      setSaveResult(response);
    } catch (err) {
      setSaveError(err.message || "Unable to save edited PDF.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDownload() {
    if (!saveResult || isDownloading) return;
    setSaveError("");
    setIsDownloading(true);
    try {
      await downloadDocument(
        saveResult.document_id,
        saveResult.edited_filename
      );
    } catch (err) {
      setSaveError(err.message || "Unable to download edited PDF.");
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Editing"
        title="Edit PDF"
        description="Place editable text, text boxes, highlights, shapes, and freehand drawings onto PDF pages without altering your original document."
        backTo="/tools"
        icon={<FilePenLine className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Source Document Selection */}
        {(!selectedDoc || showDocPicker) && (
          <div className="mb-6">
            <DocumentSelector
              multiple={false}
              selectedIds={selectedDoc ? [selectedDoc.id] : []}
              onSelectSingle={(doc) => {
                setSelectedDoc(doc);
                loadMetadataForDoc(doc);
              }}
            />
          </div>
        )}

        {selectedDoc && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                {selectedDoc.original_filename}
              </span>
              <span>•</span>
              <span>
                {metadata?.page_count || selectedDoc.page_count}{" "}
                {(metadata?.page_count || selectedDoc.page_count) === 1
                  ? "page"
                  : "pages"}
              </span>
              <span>•</span>
              <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-blue-800">
                Unsaved Overlays: {currentPageOps.length} on page {activePage} (
                {history.present.length} total)
              </span>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowDocPicker((prev) => !prev)}
            >
              {showDocPicker ? "Hide PDF Picker" : "Switch PDF"}
            </Button>
          </div>
        )}

        {isLoadingMeta && (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
            <Loader2
              className="h-5 w-5 animate-spin text-blue-600"
              aria-hidden="true"
            />
            <span>Loading PDF page metadata...</span>
          </div>
        )}

        {metaError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <span className="flex items-center gap-2">
              <AlertCircle
                className="h-5 w-5 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              {metaError}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadMetadataForDoc(selectedDoc)}
            >
              Retry
            </Button>
          </div>
        )}

        {selectedDoc && metadata && currentPageMeta && (
          <>
            {/* Overlay Mode Notice */}
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs text-blue-900">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
                aria-hidden="true"
              />
              <span>
                The editor overlays new text, highlights, shapes, and strokes
                onto existing PDF pages (saved PDF background vs. dashed unsaved
                overlays) and does not reflow existing PDF paragraphs.
              </span>
            </div>

            {/* Editing Toolbar */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3">
              <div
                role="toolbar"
                aria-label="PDF editing tools"
                className="flex flex-wrap items-center gap-1.5"
              >
                {EDITOR_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  const isActive = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveTool(tool.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                        isActive
                          ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tool.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={history.past.length === 0}
                  aria-label="Undo"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={history.future.length === 0}
                  aria-label="Redo"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Redo</span>
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  disabled={!selectedId}
                  aria-label="Delete selected overlay"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearCurrentPage}
                  disabled={currentPageOps.length === 0}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear Page</span>
                </button>
              </div>
            </div>

            {/* Main 3-Column Editor Grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left Rail: Page Thumbnails */}
              <aside className="rounded-2xl border border-slate-200 bg-slate-50/50 p-3 lg:col-span-2">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Pages ({metadata.page_count})
                  </span>
                </div>
                <div className="flex max-h-[540px] gap-2 overflow-x-auto lg:flex-col lg:overflow-y-auto">
                  {metadata.pages.map((p) => {
                    const isCurrent = p.page_number === activePage;
                    const thumbUrl = thumbnailUrls[p.page_number];
                    const pageOpCount = history.present.filter(
                      (op) => op.page_number === p.page_number
                    ).length;

                    return (
                      <button
                        key={p.page_number}
                        type="button"
                        onClick={() => {
                          setActivePage(p.page_number);
                          setSelectedId(null);
                        }}
                        className={`flex shrink-0 flex-col items-center rounded-xl border p-2 transition-all ${
                          isCurrent
                            ? "border-blue-600 bg-blue-50/80 ring-1 ring-blue-600"
                            : "border-slate-200 bg-white hover:border-blue-300"
                        }`}
                      >
                        <div className="flex h-20 w-16 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-100">
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={`Thumbnail page ${p.page_number}`}
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <span className="text-xs font-semibold text-slate-400">
                              {p.page_number}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-700">
                          <span>Page {p.page_number}</span>
                          {pageOpCount > 0 && (
                            <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-bold text-white">
                              {pageOpCount}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Center Stage: Preview + Overlay Canvas */}
              <div className="flex flex-col gap-3 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={activePage <= 1}
                      onClick={() => {
                        setActivePage((p) => Math.max(1, p - 1));
                        setSelectedId(null);
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="px-2 text-xs font-semibold text-slate-800">
                      Page {activePage} of {metadata.page_count}
                    </span>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={activePage >= metadata.page_count}
                      onClick={() => {
                        setActivePage((p) =>
                          Math.min(metadata.page_count, p + 1)
                        );
                        setSelectedId(null);
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Zoom out"
                      disabled={zoom <= 0.5}
                      onClick={() =>
                        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span
                      data-testid="zoom-level"
                      className="min-w-[44px] text-center text-xs font-semibold text-slate-800"
                    >
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      aria-label="Zoom in"
                      disabled={zoom >= 2.0}
                      onClick={() =>
                        setZoom((z) => Math.min(2.0, Number((z + 0.25).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1.0)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Maximize2 className="h-3 w-3" aria-hidden="true" />
                      <span>Fit</span>
                    </button>
                  </div>
                </div>

                <PdfEditorCanvas
                  pageMeta={currentPageMeta}
                  previewUrl={previewUrls[activePage] || ""}
                  isLoadingPreview={loadingPreviewPage === activePage}
                  previewError={previewError}
                  onRetryPreview={() =>
                    fetchPreviewForPage(selectedDoc.id, activePage)
                  }
                  zoom={zoom}
                  activeTool={activeTool}
                  toolStyle={toolStyle}
                  operations={currentPageOps}
                  selectedId={selectedId}
                  onSelectOperation={setSelectedId}
                  onAddOperation={handleAddOperation}
                  onUpdateOperation={handleUpdateOperation}
                  onUpdateOperationTransient={handleUpdateOperationTransient}
                />
              </div>

              {/* Right Inspector: Tool / Selected Overlay Style & Save Controls */}
              <aside className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {selectedOp
                      ? `Selected: ${selectedOp.type.toUpperCase()}`
                      : `Tool Settings (${
                          EDITOR_TOOLS.find((t) => t.id === activeTool)?.label ||
                          activeTool
                        })`}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {selectedOp
                      ? "Adjust selected overlay properties or drag on the page."
                      : "Configure defaults before placing or drawing on the page."}
                  </p>
                </div>

                {(activeTool === "text" ||
                  activeTool === "textbox" ||
                  selectedOp?.type === "text" ||
                  selectedOp?.type === "textbox") && (
                  <div className="space-y-3 border-t border-slate-100 pt-4">
                    <div>
                      <label
                        htmlFor="editor-text-content"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Text Content
                      </label>
                      <textarea
                        id="editor-text-content"
                        rows={2}
                        maxLength={2000}
                        value={
                          selectedOp?.type === "text" ||
                          selectedOp?.type === "textbox"
                            ? selectedOp.text
                            : toolStyle.text
                        }
                        onChange={(e) => {
                          if (
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                          ) {
                            updateSelectedOpField({ text: e.target.value });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              text: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="editor-font-size"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Font Size (pt)
                      </label>
                      <input
                        id="editor-font-size"
                        type="number"
                        min={6}
                        max={144}
                        value={
                          selectedOp?.type === "text" ||
                          selectedOp?.type === "textbox"
                            ? selectedOp.font_size
                            : toolStyle.fontSize
                        }
                        onChange={(e) => {
                          const size = Math.min(
                            144,
                            Math.max(6, Number(e.target.value) || 12)
                          );
                          if (
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                          ) {
                            updateSelectedOpField({ font_size: size });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              fontSize: size,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    {(activeTool === "textbox" ||
                      selectedOp?.type === "textbox") && (
                      <div>
                        <label
                          htmlFor="editor-text-align"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Text Alignment
                        </label>
                        <select
                          id="editor-text-align"
                          value={
                            selectedOp?.type === "textbox"
                              ? selectedOp.align || "left"
                              : toolStyle.align
                          }
                          onChange={(e) => {
                            if (selectedOp?.type === "textbox") {
                              updateSelectedOpField({ align: e.target.value });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                align: e.target.value,
                              }));
                            }
                          }}
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="editor-primary-color"
                        className="block text-xs font-medium text-slate-700"
                      >
                        {activeTool === "highlight" ||
                        selectedOp?.type === "highlight"
                          ? "Highlight Color"
                          : "Color"}
                      </label>
                      <input
                        id="editor-primary-color"
                        type="color"
                        value={
                          selectedOp
                            ? selectedOp.color
                            : activeTool === "highlight"
                              ? toolStyle.highlightColor
                              : toolStyle.color
                        }
                        onChange={(e) => {
                          if (selectedOp) {
                            updateSelectedOpField({ color: e.target.value });
                          } else if (activeTool === "highlight") {
                            setToolStyle((prev) => ({
                              ...prev,
                              highlightColor: e.target.value,
                            }));
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              color: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-slate-200 p-1"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="editor-opacity"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Opacity (
                        {Math.round(
                          (selectedOp ? selectedOp.opacity : toolStyle.opacity) *
                            100
                        )}
                        %)
                      </label>
                      <input
                        id="editor-opacity"
                        type="range"
                        min={0.1}
                        max={1.0}
                        step={0.05}
                        value={
                          selectedOp ? selectedOp.opacity : toolStyle.opacity
                        }
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (selectedOp) {
                            updateSelectedOpField({ opacity: val });
                          } else {
                            setToolStyle((prev) => ({ ...prev, opacity: val }));
                          }
                        }}
                        className="mt-3 w-full accent-blue-600"
                      />
                    </div>
                  </div>

                  {(activeTool === "rect" ||
                    activeTool === "circle" ||
                    activeTool === "line" ||
                    activeTool === "freehand" ||
                    selectedOp?.type === "rect" ||
                    selectedOp?.type === "circle" ||
                    selectedOp?.type === "line" ||
                    selectedOp?.type === "freehand") && (
                    <div>
                      <label
                        htmlFor="editor-stroke-width"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Stroke Width (pt)
                      </label>
                      <input
                        id="editor-stroke-width"
                        type="number"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={
                          selectedOp?.stroke_width ?? toolStyle.strokeWidth
                        }
                        onChange={(e) => {
                          const sw = Math.min(
                            30,
                            Math.max(0.5, Number(e.target.value) || 2)
                          );
                          if (selectedOp && "stroke_width" in selectedOp) {
                            updateSelectedOpField({ stroke_width: sw });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              strokeWidth: sw,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  )}

                  {(activeTool === "rect" ||
                    activeTool === "circle" ||
                    activeTool === "textbox" ||
                    selectedOp?.type === "rect" ||
                    selectedOp?.type === "circle" ||
                    selectedOp?.type === "textbox") && (
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={
                            selectedOp
                              ? Boolean(selectedOp.fill_color)
                              : toolStyle.useFill
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            if (selectedOp) {
                              updateSelectedOpField({
                                fill_color: checked
                                  ? toolStyle.fillColor
                                  : null,
                              });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                useFill: checked,
                              }));
                            }
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span>Fill Background</span>
                      </label>
                      {(selectedOp
                        ? Boolean(selectedOp.fill_color)
                        : toolStyle.useFill) && (
                        <input
                          type="color"
                          aria-label="Fill background color"
                          value={
                            selectedOp?.fill_color || toolStyle.fillColor
                          }
                          onChange={(e) => {
                            if (selectedOp) {
                              updateSelectedOpField({
                                fill_color: e.target.value,
                              });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                fillColor: e.target.value,
                              }));
                            }
                          }}
                          className="h-8 w-full cursor-pointer rounded-lg border border-slate-200 p-0.5"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Output Filename & Save */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div>
                    <label
                      htmlFor="editor-output-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Output Filename (Optional)
                    </label>
                    <input
                      id="editor-output-name"
                      type="text"
                      maxLength={200}
                      value={outputFilename}
                      onChange={(e) => setOutputFilename(e.target.value)}
                      placeholder="Leave blank for _edited.pdf"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={handleSave}
                    disabled={history.present.length === 0 || isSaving}
                    className="w-full"
                  >
                    {isSaving ? (
                      <>
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Saving Edited PDF...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" aria-hidden="true" />
                        <span>Save Edited PDF</span>
                      </>
                    )}
                  </Button>
                </div>
              </aside>
            </div>
          </>
        )}

        {saveError && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{saveError}</span>
          </div>
        )}

        {saveResult && (
          <div
            role="status"
            className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="h-5 w-5 text-emerald-600"
                  aria-hidden="true"
                />
                <h3 className="text-base font-bold text-slate-900">
                  Edited PDF Saved
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                {saveResult.operations_applied}{" "}
                {saveResult.operations_applied === 1
                  ? "operation"
                  : "operations"}{" "}
                applied
              </span>
            </div>

            <p className="mt-2 text-sm text-slate-700">{saveResult.message}</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Output Filename</p>
                <p
                  className="mt-1 truncate text-sm font-bold text-slate-900"
                  title={saveResult.edited_filename}
                >
                  {saveResult.edited_filename}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Page Count</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {saveResult.page_count}{" "}
                  {saveResult.page_count === 1 ? "page" : "pages"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">File Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(saveResult.edited_file_size)}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleDownload}
                disabled={isDownloading}
              >
                {isDownloading ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isDownloading ? "Downloading..." : "Download PDF"}</span>
              </Button>
              <Button to="/documents" variant="outline" size="md">
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Go to My Documents</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
