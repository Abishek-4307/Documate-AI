import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { loadPdfDocument, renderPdfPage } from "../services/pdfjsClient";
import { clientToNormalized, getCssFontFamily } from "../utils/editorGeometry";
import {
  clientPointToPageNormalized,
  computeMovedImageBox,
  computeResizedImageBox,
} from "../utils/imageEditingGeometry";
import {
  findSpanAtNormalizedPoint,
  mapDomSelectionToBackendTarget,
} from "../utils/textSelectionGeometry";

const IMAGE_RESIZE_HANDLES = [
  { id: "nw", cls: "-left-1.5 -top-1.5 cursor-nwse-resize" },
  { id: "ne", cls: "-right-1.5 -top-1.5 cursor-nesw-resize" },
  { id: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
  { id: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
];

/**
 * Reusable single-page PDF.js canvas + selectable DOM text-layer renderer.
 * Renders strictly one active page at a time so multi-page PDFs stay lightweight.
 */
export default function PdfJsPageRenderer({
  pdfBytes,
  pageNumber: controlledPage,
  onPageChange,
  zoom: controlledZoom,
  onZoomChange,
  enableTextLayer = true,
  showControls = true,
  interactiveTextMode = false,
  extractedSpans = [],
  selectedSpanIds = [],
  selectionBox = null,
  replacementPreview = null,
  onTextSelectionChange,
  onTextSelectionError,
  interactiveImageMode = false,
  extractedImages = [],
  selectedImageId = null,
  cropPreviewBox = null,
  keepAspectRatio = true,
  onSelectImage,
  onImageTransformCommit,
  onDocumentLoaded,
  onPageRendered,
  onError,
}) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const docHandleRef = useRef(null);

  const [internalPage, setInternalPage] = useState(1);
  const [internalZoom, setInternalZoom] = useState(1.0);
  const [numPages, setNumPages] = useState(0);
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [pageInfo, setPageInfo] = useState(null);
  const [retryCounter, setRetryCounter] = useState(0);
  const [draftImageEdit, setDraftImageEdit] = useState(null);
  const imageDragRef = useRef(null);

  const activePage = controlledPage ?? internalPage;
  const activeZoom = controlledZoom ?? internalZoom;

  useEffect(() => {
    setDraftImageEdit(null);
    imageDragRef.current = null;
  }, [interactiveImageMode, activePage, extractedImages]);

  function startImageInteraction(e, imagePlacement, mode, handle = null) {
    if (!interactiveImageMode || !imagePlacement || !stageRef.current) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    const startPt = clientPointToPageNormalized(e.clientX, e.clientY, stageRef.current);
    if (!startPt) return;

    onSelectImage?.(imagePlacement);
    if (typeof e.currentTarget?.setPointerCapture === "function" && e.pointerId !== undefined) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic jsdom tests without capture target
      }
    }
    imageDragRef.current = {
      imagePlacement,
      mode,
      handle,
      startPt,
      origBox: { ...imagePlacement.bbox },
      latestBox: { ...imagePlacement.bbox },
      moved: false,
    };
  }

  function handleImagePointerMove(e) {
    const drag = imageDragRef.current;
    if (!drag || !stageRef.current) return;
    const pt = clientPointToPageNormalized(e.clientX, e.clientY, stageRef.current);
    if (!pt) return;
    const dx = pt.x - drag.startPt.x;
    const dy = pt.y - drag.startPt.y;
    if (!drag.moved && Math.hypot(dx, dy) < 0.004) return;

    drag.moved = true;
    const nextBox =
      drag.mode === "move"
        ? computeMovedImageBox(drag.origBox, dx, dy)
        : computeResizedImageBox(drag.origBox, drag.handle || "se", dx, dy, {
            keepAspectRatio,
          });
    if (!nextBox) return;
    drag.latestBox = nextBox;
    setDraftImageEdit({
      imageId: drag.imagePlacement.image_id,
      bbox: nextBox,
    });
  }

  function finishImageInteraction() {
    const drag = imageDragRef.current;
    if (!drag) return;
    imageDragRef.current = null;
    const committedBox = drag.latestBox;
    const wasMoved = drag.moved;
    const mode = drag.mode;
    const imagePlacement = drag.imagePlacement;
    setDraftImageEdit(null);

    if (wasMoved && committedBox) {
      onImageTransformCommit?.({
        type: mode,
        image: imagePlacement,
        bbox: committedBox,
      });
    }
  }

  function updatePage(nextPage) {
    const clamped = Math.max(1, Math.min(numPages || 1, nextPage));
    if (onPageChange) {
      onPageChange(clamped);
    } else {
      setInternalPage(clamped);
    }
  }

  function updateZoom(nextZoom) {
    const clamped = Math.min(2.5, Math.max(0.5, Number(nextZoom.toFixed(2))));
    if (onZoomChange) {
      onZoomChange(clamped);
    } else {
      setInternalZoom(clamped);
    }
  }

  // Load PDF document once per pdfBytes change
  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setPageInfo(null);
    setNumPages(0);

    if (!pdfBytes) {
      return undefined;
    }

    setIsLoadingDoc(true);
    loadPdfDocument(pdfBytes)
      .then((handle) => {
        if (cancelled) {
          handle.destroy();
          return;
        }
        docHandleRef.current = handle;
        setNumPages(handle.numPages);
        setIsLoadingDoc(false);
        onDocumentLoaded?.({ numPages: handle.numPages });
      })
      .catch((err) => {
        if (cancelled) return;
        const message = err?.message || "Unable to load PDF document.";
        setErrorMsg(message);
        setIsLoadingDoc(false);
        onError?.(err);
      });

    return () => {
      cancelled = true;
      const existing = docHandleRef.current;
      docHandleRef.current = null;
      existing?.destroy();
    };
  }, [pdfBytes, retryCounter, onDocumentLoaded, onError]);

  // Render strictly the current active page + selectable text layer
  useEffect(() => {
    const handle = docHandleRef.current;
    if (!handle || !numPages || !canvasRef.current) {
      return undefined;
    }

    const boundedPage = Math.max(1, Math.min(numPages, activePage));
    setIsRenderingPage(true);
    setErrorMsg("");

    const task = renderPdfPage({
      pdfDocument: handle.pdfDocument,
      pageNumber: boundedPage,
      canvas: canvasRef.current,
      textLayerContainer: enableTextLayer ? textLayerRef.current : null,
      zoom: activeZoom,
    });

    task.promise
      .then((info) => {
        if (!info) return;
        setPageInfo(info);
        setIsRenderingPage(false);
        onPageRendered?.(info);
      })
      .catch((err) => {
        const message = err?.message || `Unable to render page ${boundedPage}.`;
        setErrorMsg(message);
        setIsRenderingPage(false);
        onError?.(err);
      });

    return () => {
      task.cancel();
    };
  }, [numPages, activePage, activeZoom, enableTextLayer, onPageRendered, onError]);

  function handleTextInteractionEnd(event) {
    if (!interactiveTextMode || !stageRef.current || !onTextSelectionChange) {
      return;
    }
    const stageRect = stageRef.current.getBoundingClientRect();
    if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) {
      return;
    }

    // 1. Check active DOM text selection range inside the PDF.js text layer
    const domSel = typeof window !== "undefined" ? window.getSelection?.() : null;
    if (
      domSel &&
      !domSel.isCollapsed &&
      domSel.rangeCount > 0 &&
      textLayerRef.current
    ) {
      const range = domSel.getRangeAt(0);
      const selectedStr = domSel.toString().trim();
      const insideLayer =
        textLayerRef.current.contains(range.commonAncestorContainer) ||
        textLayerRef.current.contains(range.startContainer) ||
        textLayerRef.current.contains(range.endContainer);

      if (insideLayer && selectedStr.length > 0 && typeof range.getClientRects === "function") {
        const rects = Array.from(range.getClientRects());
        const mapped = mapDomSelectionToBackendTarget({
          clientRects: rects,
          stageRect,
          extractedSpans,
          selectedText: selectedStr,
          pageNumber: activePage,
        });
        if (mapped.error) {
          onTextSelectionError?.(mapped.error);
          return;
        }
        onTextSelectionChange(mapped);
        return;
      }
    }

    // 2. Fallback: single click on a PDF.js span / backend span bbox
    if (typeof event?.clientX === "number" && typeof event?.clientY === "number") {
      const normPt = clientToNormalized(event.clientX, event.clientY, stageRect);
      let clickedSpan = findSpanAtNormalizedPoint(normPt, extractedSpans);

      // If click hit a specific PDF.js textLayer span element, map its exact DOM rect geometrically
      if (!clickedSpan && textLayerRef.current && event.target && textLayerRef.current.contains(event.target)) {
        const spanEl = event.target.closest?.("span");
        if (spanEl && typeof spanEl.getBoundingClientRect === "function") {
          const r = spanEl.getBoundingClientRect();
          const mappedClick = mapDomSelectionToBackendTarget({
            clientRects: [r],
            stageRect,
            extractedSpans,
            selectedText: spanEl.textContent || "",
            pageNumber: activePage,
          });
          if (!mappedClick.error) {
            onTextSelectionChange(mappedClick);
            return;
          }
        }
      }

      if (clickedSpan) {
        onTextSelectionChange({
          selector: {
            page_number: activePage,
            span_id: clickedSpan.span_id,
            selection_box: clickedSpan.bbox,
            expected_original_text: clickedSpan.text,
          },
          matchedSpans: [clickedSpan],
          selectionBox: clickedSpan.bbox,
          selectedText: clickedSpan.text,
          error: null,
        });
      }
    }
  }

  const selectedSpanSet = new Set(selectedSpanIds || []);
  const highlightedSpans = (extractedSpans || []).filter((sp) =>
    selectedSpanSet.has(sp.span_id)
  );

  return (
    <div data-testid="pdfjs-renderer-root" className="flex flex-col gap-3">
      {showControls && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="PDF.js Previous page"
              disabled={!numPages || activePage <= 1}
              onClick={() => updatePage(activePage - 1)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span
              data-testid="pdfjs-page-indicator"
              className="px-2 text-xs font-semibold text-slate-800"
            >
              {numPages > 0 ? `Page ${activePage} of ${numPages}` : "No PDF loaded"}
            </span>
            <button
              type="button"
              aria-label="PDF.js Next page"
              disabled={!numPages || activePage >= numPages}
              onClick={() => updatePage(activePage + 1)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="PDF.js Zoom out"
              disabled={activeZoom <= 0.5}
              onClick={() => updateZoom(activeZoom - 0.25)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </button>
            <span
              data-testid="pdfjs-zoom-level"
              className="min-w-[44px] text-center text-xs font-semibold text-slate-800"
            >
              {Math.round(activeZoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="PDF.js Zoom in"
              disabled={activeZoom >= 2.5}
              onClick={() => updateZoom(activeZoom + 0.25)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="PDF.js Fit page"
              onClick={() => updateZoom(1.0)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>Fit</span>
            </button>
          </div>
        </div>
      )}

      <div className="relative flex min-h-[360px] items-start justify-center overflow-auto rounded-2xl border border-slate-200 bg-slate-100/80 p-4 sm:p-6">
        {errorMsg ? (
          <div
            role="alert"
            className="flex min-h-[300px] flex-col items-center justify-center gap-3 p-6 text-center text-sm text-rose-700"
          >
            <AlertCircle className="h-7 w-7 text-rose-600" aria-hidden="true" />
            <p>{errorMsg}</p>
            <button
              type="button"
              onClick={() => setRetryCounter((c) => c + 1)}
              className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
            >
              Retry Load
            </button>
          </div>
        ) : (
          <div
            ref={stageRef}
            data-testid="pdfjs-page-stage"
            onPointerUp={handleTextInteractionEnd}
            className="relative shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-white shadow-md"
          >
            {(isLoadingDoc || isRenderingPage) && (
              <div
                data-testid="pdfjs-loading-indicator"
                className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-white/80 text-xs font-medium text-slate-600"
              >
                <Loader2
                  className="h-5 w-5 animate-spin text-blue-600"
                  aria-hidden="true"
                />
                <span>
                  {isLoadingDoc
                    ? "Loading PDF document..."
                    : `Rendering page ${activePage}...`}
                </span>
              </div>
            )}
            <canvas
              ref={canvasRef}
              data-testid="pdfjs-page-canvas"
              className="block"
            />

            {/* Normalized highlight & client-preview overlay layer */}
            {interactiveTextMode && (
              <div
                data-testid="pdfjs-selection-overlay"
                className="pointer-events-none absolute inset-0 z-10"
              >
                {highlightedSpans.map((sp) => (
                  <div
                    key={sp.span_id}
                    data-testid="selected-span-highlight"
                    style={{
                      left: `${sp.bbox.x * 100}%`,
                      top: `${sp.bbox.y * 100}%`,
                      width: `${sp.bbox.width * 100}%`,
                      height: `${sp.bbox.height * 100}%`,
                    }}
                    className="absolute rounded-xs bg-blue-500/20 ring-1 ring-blue-600/80"
                  />
                ))}

                {selectionBox && (
                  <div
                    data-testid="selection-boundary-box"
                    style={{
                      left: `${selectionBox.x * 100}%`,
                      top: `${selectionBox.y * 100}%`,
                      width: `${selectionBox.width * 100}%`,
                      height: `${selectionBox.height * 100}%`,
                    }}
                    className="absolute rounded-xs border-2 border-dashed border-violet-600/90"
                  />
                )}

                {replacementPreview?.visible &&
                  replacementPreview.text?.trim() &&
                  selectionBox && (
                    <div
                      data-testid="replacement-client-preview"
                      style={{
                        left: `${selectionBox.x * 100}%`,
                        top: `${selectionBox.y * 100}%`,
                        minWidth: `${selectionBox.width * 100}%`,
                        minHeight: `${selectionBox.height * 100}%`,
                        fontFamily: getCssFontFamily(
                          replacementPreview.font_family
                        ),
                        fontSize: `${
                          (replacementPreview.font_size || 12) *
                          (pageInfo?.scale || 1)
                        }px`,
                        color: replacementPreview.color || "#0f172a",
                        fontWeight: replacementPreview.bold ? 700 : 400,
                        fontStyle: replacementPreview.italic
                          ? "italic"
                          : "normal",
                        textDecoration: replacementPreview.underline
                          ? "underline"
                          : "none",
                        textAlign: replacementPreview.align || "left",
                        lineHeight: replacementPreview.line_spacing || 1.25,
                      }}
                      className="absolute overflow-visible rounded-xs border border-emerald-500 bg-white/95 px-1 shadow-sm"
                    >
                      <span className="whitespace-pre-wrap">
                        {replacementPreview.text}
                      </span>
                    </div>
                  )}
              </div>
            )}

            {enableTextLayer && (
              <div
                ref={textLayerRef}
                data-testid="pdfjs-text-layer"
                className="textLayer"
                aria-label="Selectable PDF text layer"
              />
            )}

            {interactiveImageMode && (
              <div
                data-testid="pdfjs-image-overlay"
                onPointerMove={handleImagePointerMove}
                onPointerUp={finishImageInteraction}
                onPointerCancel={finishImageInteraction}
                className="absolute inset-0 z-20 touch-none select-none"
              >
                {(extractedImages || []).map((img) => {
                  const isSelected = img.image_id === selectedImageId;
                  const box =
                    draftImageEdit?.imageId === img.image_id
                      ? draftImageEdit.bbox
                      : img.bbox;
                  return (
                    <div
                      key={img.image_id}
                      data-testid="pdf-image-box"
                      data-image-id={img.image_id}
                      data-selected={isSelected ? "true" : "false"}
                      onPointerDown={(e) => startImageInteraction(e, img, "move")}
                      style={{
                        left: `${box.x * 100}%`,
                        top: `${box.y * 100}%`,
                        width: `${box.width * 100}%`,
                        height: `${box.height * 100}%`,
                      }}
                      className={`absolute cursor-move rounded-xs transition-colors ${
                        isSelected
                          ? "border-2 border-emerald-600 bg-emerald-500/10 ring-2 ring-emerald-400/50"
                          : "border border-dashed border-sky-500/80 bg-sky-500/5 hover:border-emerald-500 hover:bg-emerald-500/10"
                      }`}
                    >
                      {isSelected && cropPreviewBox && (
                        <div
                          data-testid="image-crop-preview-box"
                          style={{
                            left: `${cropPreviewBox.x * 100}%`,
                            top: `${cropPreviewBox.y * 100}%`,
                            width: `${cropPreviewBox.width * 100}%`,
                            height: `${cropPreviewBox.height * 100}%`,
                          }}
                          className="pointer-events-none absolute border-2 border-dashed border-violet-600 bg-violet-500/15"
                        />
                      )}
                      {isSelected &&
                        IMAGE_RESIZE_HANDLES.map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            aria-label={`Resize image ${h.id}`}
                            data-testid={`image-resize-handle-${h.id}`}
                            onPointerDown={(e) =>
                              startImageInteraction(e, img, "resize", h.id)
                            }
                            className={`absolute h-3 w-3 rounded-full border border-white bg-emerald-600 shadow ${h.cls}`}
                          />
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {pageInfo && (
        <p
          data-testid="pdfjs-page-status"
          className="text-xs text-slate-500"
        >
          Rendered Page {pageInfo.pageNumber} ({Math.round(pageInfo.pdfWidthPt)} ×{" "}
          {Math.round(pageInfo.pdfHeightPt)} pt, {pageInfo.textItemCount} text{" "}
          {pageInfo.textItemCount === 1 ? "run" : "runs"})
        </p>
      )}
    </div>
  );
}
