import { useEffect, useState } from "react";
import { AlertCircle, BookOpen, FileText, Loader2, X } from "lucide-react";
import { getEditingPagePreview } from "../services/api";
import Button from "./Button";

export default function CitedPagePreviewModal({ citation, onClose }) {
  const [imageUrl, setImageUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (!citation) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [citation, onClose]);

  useEffect(() => {
    if (!citation) {
      setImageUrl("");
      setPreviewError("");
      return undefined;
    }

    if (
      citation.preview_available === false ||
      citation.document_available === false
    ) {
      setImageUrl("");
      setIsLoading(false);
      setPreviewError(
        "The source PDF has been deleted or detached, so page preview is no longer available."
      );
      return undefined;
    }

    let cancelled = false;
    let objectUrl = "";

    async function loadPagePreview() {
      setIsLoading(true);
      setPreviewError("");
      try {
        const blob = await getEditingPagePreview(citation.document_id, {
          pageNumber: citation.page_number,
          dpi: 150,
        });
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err?.message || "Unable to load preview for the cited PDF page."
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    loadPagePreview();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [citation]);

  if (!citation) {
    return null;
  }

  const similarityPct = Math.round((citation.score || 0) * 100);
  const sourceLabel =
    citation.source_type === "ocr" ? "OCR Extracted Text" : "Embedded PDF Text";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cited-page-preview-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Page {citation.page_number}</span>
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                {sourceLabel}
              </span>
              {typeof citation.score === "number" && (
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                  {similarityPct}% match
                </span>
              )}
            </div>
            <h2
              id="cited-page-preview-title"
              className="mt-1.5 truncate text-base font-bold text-slate-900"
              title={citation.document_filename}
            >
              {citation.document_filename}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close page preview"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-5">
          <div className="border-b border-slate-200 bg-slate-50/70 p-5 lg:col-span-2 lg:border-r lg:border-b-0">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
              <FileText className="h-4 w-4 text-violet-600" aria-hidden="true" />
              <span>
                {typeof citation.chunk_index === "number"
                  ? `Retrieved Excerpt (Chunk #${citation.chunk_index})`
                  : "Page Reference Note"}
              </span>
            </div>
            <blockquote className="mt-3 rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700 shadow-2xs">
              {citation.excerpt ||
                "Excerpt unavailable because the source document is no longer stored."}
            </blockquote>
          </div>

          <div className="flex min-h-[340px] items-center justify-center bg-slate-100 p-4 lg:col-span-3">
            {isLoading && (
              <div className="flex flex-col items-center gap-2 text-sm text-slate-600">
                <Loader2
                  className="h-6 w-6 animate-spin text-blue-600"
                  aria-hidden="true"
                />
                <span>Rendering page {citation.page_number} preview...</span>
              </div>
            )}

            {!isLoading && previewError && (
              <div
              role="alert"
              className="flex max-w-sm items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{previewError}</span>
              </div>
            )}

            {!isLoading && !previewError && imageUrl && (
              <img
                src={imageUrl}
                alt={`Preview of page ${citation.page_number} of ${citation.document_filename}`}
                className="max-h-[65vh] w-auto rounded-lg border border-slate-300 bg-white object-contain shadow-sm"
              />
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-white px-6 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close Preview
          </Button>
        </div>
      </div>
    </div>
  );
}
