import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  FileOutput,
  FilePlus2,
  Files,
  GripVertical,
  Loader2,
  RefreshCw,
  RotateCw,
  Save,
  Scissors,
  Trash2,
} from "lucide-react";
import Button from "./Button";
import { loadPdfDocument } from "../services/pdfjsClient";
import {
  formatPageDimensions,
  isOrderModified,
  isValidCompletePermutation,
  PAGE_THUMB_BATCH_SIZE,
  reorderPageArray,
  STANDARD_PAGE_SIZE_PRESETS,
} from "../utils/pageManagementUtils";

/**
 * Interactive Step 5 PDF Page Management workspace integrated inside EditPdfPage.
 * Uses PDF.js lazily to render windowed page thumbnails and coordinates structural
 * backend operations while never mutating original PDFs.
 */
export default function PageManagementWorkspace({
  selectedDoc,
  pdfBytes,
  isLoadingPdfBytes,
  pageInfoData,
  isLoadingPageInfo,
  pageInfoError,
  onReloadPageInfo,
  availableDocuments = [],
  activePage,
  onJumpToPage,
  onInsertBlank,
  onInsertFromPdf,
  onDeletePages,
  onReorderPages,
  onRotatePages,
  onDuplicatePages,
  onExtractPages,
  onSplitDocument,
  onMergeDocuments,
  onOpenDocument,
  onDownloadDocument,
  isMutatingPages,
  pageEditError,
  pageEditResult,
  splitResult,
}) {
  const totalPages = pageInfoData?.page_count || selectedDoc?.page_count || 0;
  const pagesByNumber = useMemo(() => {
    const map = {};
    (pageInfoData?.pages || []).forEach((p) => {
      map[p.page_number] = p;
    });
    return map;
  }, [pageInfoData]);

  // Page selection, draft reorder order, and visible thumbnail pagination
  const [selectedPages, setSelectedPages] = useState([]);
  const [draftOrder, setDraftOrder] = useState([]);
  const [dragIndex, setDragIndex] = useState(null);
  const [thumbLimit, setThumbLimit] = useState(PAGE_THUMB_BATCH_SIZE);
  const [renderedThumbs, setRenderedThumbs] = useState({});
  const pdfHandleRef = useRef(null);

  // Blank page insertion state
  const [blankPosition, setBlankPosition] = useState("end");
  const [blankTargetPage, setBlankTargetPage] = useState(1);
  const [blankCount, setBlankCount] = useState(1);
  const [blankSize, setBlankSize] = useState("match_target");
  const [blankOrientation, setBlankOrientation] = useState("portrait");
  const [customWidthPt, setCustomWidthPt] = useState("595");
  const [customHeightPt, setCustomHeightPt] = useState("842");

  // Insert from another PDF state
  const [insertSourceDocId, setInsertSourceDocId] = useState("");
  const [insertSourceRanges, setInsertSourceRanges] = useState("");
  const [insertPdfPosition, setInsertPdfPosition] = useState("end");
  const [insertPdfTargetPage, setInsertPdfTargetPage] = useState(1);

  // Duplicate / Extract / Output name state
  const [duplicateCount, setDuplicateCount] = useState(1);
  const [duplicatePos, setDuplicatePos] = useState("after_each");
  const [outputFilename, setOutputFilename] = useState("");

  // Split state
  const [splitMode, setSplitMode] = useState("every_page");
  const [splitGroupSize, setSplitGroupSize] = useState(2);
  const [splitRanges, setSplitRanges] = useState("1-2");
  const [splitPrefix, setSplitPrefix] = useState("");

  // Merge state (ordered items with optional page ranges)
  const [mergeSources, setMergeSources] = useState([]);
  const [mergeOutputName, setMergeOutputName] = useState("merged_document.pdf");

  // Destructive/multi-document confirmation dialog state
  const [pendingConfirm, setPendingConfirm] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);

  // Sync draftOrder, selectedPages, and merge defaults whenever pageInfoData or mutation result updates
  useEffect(() => {
    const count = pageInfoData?.page_count || 0;
    const seq = Array.from({ length: count }, (_, idx) => idx + 1);
    setDraftOrder(seq);
    setSelectedPages([]);
    setDragIndex(null);
    setPendingConfirm(null);
    setThumbLimit(Math.max(PAGE_THUMB_BATCH_SIZE, Math.min(count, activePage + 8)));
    setBlankTargetPage(Math.min(activePage || 1, Math.max(1, count)));
    setInsertPdfTargetPage(Math.min(activePage || 1, Math.max(1, count)));
  }, [pageInfoData, pageEditResult]);

  const otherOwnedDocs = useMemo(
    () =>
      (availableDocuments || []).filter(
        (d) => d?.id && d.id !== selectedDoc?.id
      ),
    [availableDocuments, selectedDoc?.id]
  );

  useEffect(() => {
    if (!insertSourceDocId && otherOwnedDocs.length > 0) {
      setInsertSourceDocId(otherOwnedDocs[0].id);
    }
    if (selectedDoc?.id && mergeSources.length === 0) {
      const next = [{ document_id: selectedDoc.id, ranges: "" }];
      if (otherOwnedDocs.length > 0) {
        next.push({ document_id: otherOwnedDocs[0].id, ranges: "" });
      }
      setMergeSources(next);
    } else if (
      selectedDoc?.id &&
      mergeSources.length === 1 &&
      mergeSources[0].document_id === selectedDoc.id &&
      otherOwnedDocs.length > 0
    ) {
      setMergeSources([
        mergeSources[0],
        { document_id: otherOwnedDocs[0].id, ranges: "" },
      ]);
    }
  }, [selectedDoc?.id, otherOwnedDocs]);

  // Efficient windowed PDF.js thumbnail renderer (never renders every high-res page at once)
  useEffect(() => {
    let cancelled = false;
    setRenderedThumbs({});

    if (!pdfBytes || !totalPages) {
      return undefined;
    }

    async function renderVisibleWindow() {
      let handle = null;
      try {
        handle = await loadPdfDocument(pdfBytes);
        if (cancelled) {
          handle.destroy();
          return;
        }
        pdfHandleRef.current = handle;

        const maxVisible = Math.min(totalPages, thumbLimit);
        for (let pno = 1; pno <= maxVisible; pno += 1) {
          if (cancelled) break;
          const page = await handle.pdfDocument.getPage(pno);
          if (cancelled) break;
          const baseVp = page.getViewport({ scale: 1 });
          const scale = Math.min(0.45, Math.max(0.18, 130 / Math.max(baseVp.width, 1)));
          const vp = page.getViewport({ scale });

          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            if (!cancelled && typeof canvas.toDataURL === "function") {
              const dataUrl = canvas.toDataURL("image/png");
              setRenderedThumbs((prev) => ({ ...prev, [pno]: dataUrl }));
            }
          }
        }
      } catch {
        // Fallback gracefully to metadata cards if thumbnail canvas fails
      } finally {
        if (handle) {
          pdfHandleRef.current = null;
          handle.destroy();
        }
      }
    }

    renderVisibleWindow();

    return () => {
      cancelled = true;
    };
  }, [pdfBytes, totalPages, thumbLimit]);

  const orderChanged = isOrderModified(draftOrder, totalPages);
  const canSaveReorder =
    orderChanged && isValidCompletePermutation(draftOrder, totalPages);
  const sortedSelection = useMemo(
    () => [...selectedPages].sort((a, b) => a - b),
    [selectedPages]
  );
  const deleteAllBlocked =
    totalPages > 0 && sortedSelection.length >= totalPages;

  function togglePageSelected(pageNumber) {
    setSelectedPages((prev) =>
      prev.includes(pageNumber)
        ? prev.filter((p) => p !== pageNumber)
        : [...prev, pageNumber]
    );
  }

  function handleSelectAll() {
    setSelectedPages(Array.from({ length: totalPages }, (_, idx) => idx + 1));
  }

  function handleClearSelection() {
    setSelectedPages([]);
  }

  function handleMoveCard(fromIdx, toIdx) {
    setDraftOrder((prev) => reorderPageArray(prev, fromIdx, toIdx));
  }

  function handleResetDraftOrder() {
    setDraftOrder(Array.from({ length: totalPages }, (_, idx) => idx + 1));
  }

  async function triggerDownload(docId, filename) {
    if (!docId || downloadingId) return;
    setDownloadingId(docId);
    try {
      await onDownloadDocument(docId, filename);
    } finally {
      setDownloadingId(null);
    }
  }

  function handleAddMergeSource(docId) {
    if (!docId) return;
    setMergeSources((prev) => [...prev, { document_id: docId, ranges: "" }]);
  }

  function handleConfirmAction() {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);
    if (action.kind === "delete") {
      onDeletePages({
        pages: sortedSelection,
        output_filename: outputFilename.trim() || undefined,
      });
    } else if (action.kind === "split") {
      const payload = {
        mode: splitMode,
        output_prefix: splitPrefix.trim() || undefined,
      };
      if (splitMode === "group_size") {
        payload.group_size = Math.max(1, Number(splitGroupSize) || 1);
      } else if (splitMode === "ranges") {
        payload.ranges = splitRanges;
      }
      onSplitDocument(payload);
    }
  }

  const visibleOrder = draftOrder.slice(0, thumbLimit);

  return (
    <div
      data-testid="page-management-workspace"
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
    >
      {/* Left/Main Area: Page Selection Bar, Proposed Order Banner, and Draggable Thumbnails */}
      <div className="space-y-4 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Pages ({totalPages})
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
              Selected: {sortedSelection.length}
            </span>
            {pageInfoData?.has_page_labels && (
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                Page Labels Present
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSelectAll}
              disabled={totalPages === 0 || sortedSelection.length === totalPages}
            >
              Select All
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClearSelection}
              disabled={sortedSelection.length === 0}
            >
              Clear Selection
            </Button>
            <button
              type="button"
              aria-label="Refresh page info"
              onClick={onReloadPageInfo}
              disabled={isLoadingPageInfo}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoadingPageInfo ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Proposed Drag-and-Drop Order Confirmation Banner */}
        {orderChanged && (
          <div
            data-testid="reorder-preview-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
          >
            <div>
              <p className="font-semibold">
                Proposed Page Order (Not Saved Yet):{" "}
                <span className="font-mono">[{draftOrder.join(", ")}]</span>
              </p>
              <p className="text-[11px] text-amber-800">
                Drag thumbnails or use arrow buttons, then click Save Order to write a new PDF.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetDraftOrder}
                disabled={isMutatingPages}
              >
                Discard Order
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canSaveReorder || isMutatingPages}
                onClick={() =>
                  onReorderPages({
                    page_order: draftOrder,
                    output_filename: outputFilename.trim() || undefined,
                  })
                }
              >
                <Save className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Save Changes
              </Button>
            </div>
          </div>
        )}

        {pageInfoError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{pageInfoError}</span>
          </div>
        )}

        {(isLoadingPageInfo || isLoadingPdfBytes) && !pageInfoData ? (
          <div className="flex min-h-[280px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading PDF page thumbnails and metadata...</span>
          </div>
        ) : (
          <>
            <div
              data-testid="page-thumbnails-grid"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4"
            >
              {visibleOrder.map((origPageNum, idx) => {
                const info = pagesByNumber[origPageNum];
                const isSelected = selectedPages.includes(origPageNum);
                const thumbSrc = renderedThumbs[origPageNum];
                const movedHere = origPageNum !== idx + 1;

                return (
                  <div
                    key={`slot-${idx}-page-${origPageNum}`}
                    data-testid={`page-thumb-card-${origPageNum}`}
                    data-position-index={idx}
                    draggable
                    onDragStart={(e) => {
                      setDragIndex(idx);
                      if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(idx));
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (e.dataTransfer) {
                        e.dataTransfer.dropEffect = "move";
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const fallbackIdx = Number(
                        e.dataTransfer?.getData("text/plain")
                      );
                      const sourceIdx =
                        dragIndex !== null
                          ? dragIndex
                          : Number.isInteger(fallbackIdx)
                          ? fallbackIdx
                          : null;
                      if (sourceIdx !== null && sourceIdx !== idx) {
                        handleMoveCard(sourceIdx, idx);
                      }
                      setDragIndex(null);
                    }}
                    onDragEnd={() => setDragIndex(null)}
                    className={`group flex flex-col justify-between rounded-xl border bg-white p-2.5 shadow-2xs transition-all ${
                      isSelected
                        ? "border-blue-600 bg-blue-50/40 ring-2 ring-blue-500/40"
                        : "border-slate-200 hover:border-blue-300"
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-1 text-[11px]">
                      <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => togglePageSelected(origPageNum)}
                          aria-label={`Select page ${origPageNum}`}
                        />
                        <span>
                          Page {origPageNum}
                          {info?.page_label ? ` (${info.page_label})` : ""}
                        </span>
                      </label>
                      <GripVertical
                        className="h-3.5 w-3.5 cursor-grab text-slate-400"
                        aria-hidden="true"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => togglePageSelected(origPageNum)}
                      className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                    >
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={`Page ${origPageNum} preview`}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <span className="text-sm font-bold text-slate-400">
                          #{origPageNum}
                        </span>
                      )}

                      {info?.rotation ? (
                        <span className="absolute right-1.5 top-1.5 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {info.rotation}°
                        </span>
                      ) : null}

                      {movedHere && (
                        <span className="absolute bottom-1.5 left-1.5 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          Pos {idx + 1}
                        </span>
                      )}
                    </button>

                    <div className="mt-2 space-y-1.5">
                      <p className="truncate text-[10px] text-slate-500">
                        {formatPageDimensions(info)}
                      </p>
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Move page ${origPageNum} earlier`}
                            disabled={idx === 0}
                            onClick={() => handleMoveCard(idx, idx - 1)}
                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                          >
                            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move page ${origPageNum} later`}
                            disabled={idx === draftOrder.length - 1}
                            onClick={() => handleMoveCard(idx, idx + 1)}
                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                          >
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onJumpToPage?.(origPageNum)}
                          className="text-[10px] font-medium text-blue-600 hover:underline"
                        >
                          Edit Page
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {thumbLimit < draftOrder.length && (
              <div className="flex justify-center pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setThumbLimit((prev) =>
                      Math.min(draftOrder.length, prev + PAGE_THUMB_BATCH_SIZE)
                    )
                  }
                >
                  Load More Thumbnails ({draftOrder.length - thumbLimit} remaining)
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Rail: All Page Management Tools & Confirmation Dialog */}
      <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Page Management Controls
          </h2>
          <p className="text-xs text-slate-500">
            Every change generates a new PDF copy; original files are never modified.
          </p>
        </div>

        {/* Pending Destructive / Multi-Output Confirmation Banner */}
        {pendingConfirm && (
          <div
            role="dialog"
            aria-label="Confirm page management action"
            data-testid="page-action-confirm-dialog"
            className="space-y-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"
          >
            <p className="font-semibold">{pendingConfirm.title}</p>
            <p>{pendingConfirm.description}</p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isMutatingPages}
                onClick={handleConfirmAction}
                className="flex-1 bg-rose-600 text-white hover:bg-rose-700"
              >
                Confirm Action
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingConfirm(null)}
                disabled={isMutatingPages}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Selected Pages Quick Actions: Rotate, Duplicate, Extract, Delete */}
        <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
          <p className="text-xs font-semibold text-slate-800">
            Selected Pages ({sortedSelection.length})
          </p>

          <div className="flex flex-wrap gap-1.5">
            {[90, 180, 270].map((angle) => (
              <button
                key={angle}
                type="button"
                disabled={sortedSelection.length === 0 || isMutatingPages}
                onClick={() =>
                  onRotatePages({
                    angle,
                    pages: sortedSelection,
                    output_filename: outputFilename.trim() || undefined,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <RotateCw className="h-3 w-3" aria-hidden="true" />
                <span>Rotate {angle}°</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>Duplicate Copies</span>
              <input
                type="number"
                min="1"
                max="10"
                value={duplicateCount}
                onChange={(e) => setDuplicateCount(Number(e.target.value) || 1)}
                className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>Duplicate Placement</span>
              <select
                value={duplicatePos}
                onChange={(e) => setDuplicatePos(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
              >
                <option value="after_each">After Each Page</option>
                <option value="after_selection">After Selection</option>
                <option value="before_selection">Before Selection</option>
                <option value="at_end">At End</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sortedSelection.length === 0 || isMutatingPages}
              onClick={() =>
                onDuplicatePages({
                  pages: sortedSelection,
                  count: duplicateCount,
                  insert_position: duplicatePos,
                  output_filename: outputFilename.trim() || undefined,
                })
              }
            >
              <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Duplicate
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sortedSelection.length === 0 || isMutatingPages}
              onClick={() =>
                onExtractPages({
                  pages: sortedSelection,
                  preserve_requested_order: true,
                  output_filename: outputFilename.trim() || undefined,
                })
              }
            >
              <FileOutput className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Extract
            </Button>
          </div>

          <button
            type="button"
            disabled={
              sortedSelection.length === 0 || deleteAllBlocked || isMutatingPages
            }
            onClick={() =>
              setPendingConfirm({
                kind: "delete",
                title: `Delete ${sortedSelection.length} Selected Page(s)?`,
                description: `Pages [${sortedSelection.join(
                  ", "
                )}] will be removed in the new PDF copy.`,
              })
            }
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {deleteAllBlocked
                ? "Cannot Delete All Pages"
                : "Delete Selected Pages"}
            </span>
          </button>
        </div>

        {/* Insert Blank Page */}
        <div className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <FilePlus2 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            <span>Insert Blank Page</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>Position</span>
              <select
                aria-label="Blank page position"
                value={blankPosition}
                onChange={(e) => setBlankPosition(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
              >
                <option value="beginning">At Beginning</option>
                <option value="end">At End</option>
                <option value="before">Before Page</option>
                <option value="after">After Page</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>Page Size</span>
              <select
                aria-label="Blank page size"
                value={blankSize}
                onChange={(e) => setBlankSize(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
              >
                {STANDARD_PAGE_SIZE_PRESETS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>Orientation</span>
              <select
                aria-label="Blank page orientation"
                value={blankOrientation}
                onChange={(e) => setBlankOrientation(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-slate-600">
              <span>
                {blankPosition === "before" || blankPosition === "after"
                  ? "Target Page"
                  : "Count"}
              </span>
              {blankPosition === "before" || blankPosition === "after" ? (
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, totalPages)}
                  value={blankTargetPage}
                  onChange={(e) =>
                    setBlankTargetPage(Number(e.target.value) || 1)
                  }
                  className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                />
              ) : (
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={blankCount}
                  onChange={(e) => setBlankCount(Number(e.target.value) || 1)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                />
              )}
            </label>
          </div>

          {blankSize === "custom" && (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <input
                type="number"
                min="72"
                max="5000"
                aria-label="Custom width pt"
                value={customWidthPt}
                onChange={(e) => setCustomWidthPt(e.target.value)}
                placeholder="Width pt"
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              />
              <input
                type="number"
                min="72"
                max="5000"
                aria-label="Custom height pt"
                value={customHeightPt}
                onChange={(e) => setCustomHeightPt(e.target.value)}
                placeholder="Height pt"
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              />
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isMutatingPages || totalPages < 1}
            onClick={() => {
              const payload = {
                position: blankPosition,
                count: Number(blankCount) || 1,
                page_size: blankSize,
                orientation: blankOrientation,
                output_filename: outputFilename.trim() || undefined,
              };
              if (blankPosition === "before" || blankPosition === "after") {
                payload.target_page = Number(blankTargetPage) || 1;
              }
              if (blankSize === "custom") {
                payload.custom_width_pt = Number(customWidthPt) || 595;
                payload.custom_height_pt = Number(customHeightPt) || 842;
              }
              onInsertBlank(payload);
            }}
            className="w-full"
          >
            Insert Blank Page
          </Button>
        </div>

        {/* Insert Pages From Another Owned PDF */}
        <div className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Files className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>Insert From Another PDF</span>
          </div>
          {otherOwnedDocs.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              Upload another PDF in My Documents to insert its pages here.
            </p>
          ) : (
            <>
              <select
                aria-label="Source PDF to insert"
                value={insertSourceDocId}
                onChange={(e) => setInsertSourceDocId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
              >
                {otherOwnedDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.original_filename} ({d.page_count}p)
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <input
                  type="text"
                  placeholder="Pages e.g. 1-3, 5 (all)"
                  aria-label="Source page ranges to insert"
                  value={insertSourceRanges}
                  onChange={(e) => setInsertSourceRanges(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
                <select
                  aria-label="Insert PDF position"
                  value={insertPdfPosition}
                  onChange={(e) => setInsertPdfPosition(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="beginning">At Beginning</option>
                  <option value="end">At End</option>
                  <option value="before">Before Page</option>
                  <option value="after">After Page</option>
                </select>
              </div>
              {(insertPdfPosition === "before" ||
                insertPdfPosition === "after") && (
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, totalPages)}
                  aria-label="Insert target page"
                  value={insertPdfTargetPage}
                  onChange={(e) =>
                    setInsertPdfTargetPage(Number(e.target.value) || 1)
                  }
                  className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!insertSourceDocId || isMutatingPages}
                onClick={() => {
                  const payload = {
                    source_document_id: insertSourceDocId,
                    position: insertPdfPosition,
                    output_filename: outputFilename.trim() || undefined,
                  };
                  if (insertSourceRanges.trim()) {
                    payload.ranges = insertSourceRanges.trim();
                  }
                  if (
                    insertPdfPosition === "before" ||
                    insertPdfPosition === "after"
                  ) {
                    payload.target_page = Number(insertPdfTargetPage) || 1;
                  }
                  onInsertFromPdf(payload);
                }}
                className="w-full"
              >
                Insert Pages From PDF
              </Button>
            </>
          )}
        </div>

        {/* Split Document */}
        <div className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Scissors className="h-3.5 w-3.5 text-violet-600" aria-hidden="true" />
            <span>Split PDF Into Documents</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <select
              aria-label="Split mode"
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="every_page">Every Page</option>
              <option value="group_size">Equal Groups</option>
              <option value="ranges">Page Ranges</option>
            </select>
            {splitMode === "group_size" ? (
              <input
                type="number"
                min="1"
                max={Math.max(1, totalPages)}
                aria-label="Pages per group"
                value={splitGroupSize}
                onChange={(e) => setSplitGroupSize(Number(e.target.value) || 1)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              />
            ) : splitMode === "ranges" ? (
              <input
                type="text"
                aria-label="Split ranges"
                placeholder="e.g. 1-2, 3-5"
                value={splitRanges}
                onChange={(e) => setSplitRanges(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              />
            ) : (
              <span className="self-center text-[11px] text-slate-500">
                Creates {totalPages} file(s)
              </span>
            )}
          </div>
          <input
            type="text"
            placeholder="Output prefix (optional)"
            value={splitPrefix}
            onChange={(e) => setSplitPrefix(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isMutatingPages || totalPages < 1}
            onClick={() =>
              setPendingConfirm({
                kind: "split",
                title: "Confirm Multi-Document Split",
                description:
                  splitMode === "every_page"
                    ? `This will create ${totalPages} separate PDF documents in your library.`
                    : `This will split ${selectedDoc?.original_filename} into multiple PDF documents.`,
              })
            }
            className="w-full"
          >
            Split Document
          </Button>
        </div>

        {/* Merge Multiple PDFs */}
        <div className="space-y-2 rounded-xl border border-slate-200 p-3">
          <p className="text-xs font-semibold text-slate-800">
            Merge Multiple PDFs ({mergeSources.length})
          </p>
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
            {mergeSources.map((src, idx) => {
              const docObj = (availableDocuments || []).find(
                (d) => d.id === src.document_id
              );
              return (
                <div
                  key={`${src.document_id}-${idx}`}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-[11px]"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                    {idx + 1}. {docObj?.original_filename || src.document_id}
                  </span>
                  <input
                    type="text"
                    placeholder="Ranges"
                    aria-label={`Merge ranges for source ${idx + 1}`}
                    value={src.ranges || ""}
                    onChange={(e) =>
                      setMergeSources((prev) =>
                        prev.map((it, i) =>
                          i === idx ? { ...it, ranges: e.target.value } : it
                        )
                      )
                    }
                    className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                  />
                  <button
                    type="button"
                    aria-label={`Move merge source ${idx + 1} up`}
                    disabled={idx === 0}
                    onClick={() =>
                      setMergeSources((prev) => reorderPageArray(prev, idx, idx - 1))
                    }
                    className="rounded p-0.5 text-slate-600 hover:bg-white disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move merge source ${idx + 1} down`}
                    disabled={idx === mergeSources.length - 1}
                    onClick={() =>
                      setMergeSources((prev) => reorderPageArray(prev, idx, idx + 1))
                    }
                    className="rounded p-0.5 text-slate-600 hover:bg-white disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove merge source ${idx + 1}`}
                    onClick={() =>
                      setMergeSources((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="rounded p-0.5 text-rose-600 hover:bg-white"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
          {availableDocuments.length > 0 && (
            <select
              aria-label="Add PDF to merge list"
              value=""
              onChange={(e) => handleAddMergeSource(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
            >
              <option value="">+ Add PDF to merge...</option>
              {availableDocuments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.original_filename} ({d.page_count}p)
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            placeholder="Merged output filename"
            value={mergeOutputName}
            onChange={(e) => setMergeOutputName(e.target.value)}
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={mergeSources.length < 2 || isMutatingPages}
            onClick={() =>
              onMergeDocuments({
                sources: mergeSources.map((s) =>
                  s.ranges && s.ranges.trim()
                    ? { document_id: s.document_id, ranges: s.ranges.trim() }
                    : { document_id: s.document_id }
                ),
                output_filename: mergeOutputName.trim() || undefined,
              })
            }
            className="w-full"
          >
            Merge {mergeSources.length} PDFs
          </Button>
        </div>

        {/* Optional Output Filename */}
        <label className="block text-[11px] font-medium text-slate-600">
          Output Filename (optional)
          <input
            type="text"
            placeholder="e.g. updated_pages.pdf"
            value={outputFilename}
            onChange={(e) => setOutputFilename(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
          />
        </label>

        {pageEditError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{pageEditError}</span>
          </div>
        )}

        {pageEditResult && (
          <div
            data-testid="page-edit-success"
            className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
          >
            <div className="flex items-start gap-1.5 font-semibold">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{pageEditResult.message}</span>
            </div>
            <p className="text-[11px] text-emerald-800">
              {pageEditResult.edited_filename} · {pageEditResult.page_count} page(s)
            </p>
            <Button
              type="button"
              size="sm"
              disabled={Boolean(downloadingId)}
              onClick={() =>
                triggerDownload(
                  pageEditResult.document_id,
                  pageEditResult.edited_filename
                )
              }
              className="w-full"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {downloadingId === pageEditResult.document_id
                  ? "Downloading..."
                  : "Download Edited PDF"}
              </span>
            </Button>
          </div>
        )}

        {splitResult && Array.isArray(splitResult.documents) && (
          <div
            data-testid="page-split-success"
            className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
          >
            <p className="font-semibold">{splitResult.message}</p>
            <div className="max-h-36 space-y-1.5 overflow-y-auto">
              {splitResult.documents.map((docItem) => (
                <div
                  key={docItem.id}
                  className="flex items-center justify-between gap-2 rounded border border-emerald-200 bg-white px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => onOpenDocument?.(docItem)}
                    className="truncate text-left font-medium text-blue-700 hover:underline"
                    title="Open in Editor"
                  >
                    {docItem.original_filename} ({docItem.page_count}p)
                  </button>
                  <button
                    type="button"
                    aria-label={`Download ${docItem.original_filename}`}
                    disabled={Boolean(downloadingId)}
                    onClick={() =>
                      triggerDownload(docItem.id, docItem.original_filename)
                    }
                    className="rounded p-1 text-emerald-700 hover:bg-emerald-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
