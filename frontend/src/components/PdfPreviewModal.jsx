import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  X,
} from "lucide-react";
import {
  downloadDocument,
  getEditingDocumentMetadata,
  getEditingPagePreview,
} from "../services/api";
import Button from "./Button";

export default function PdfPreviewModal({ documentItem, onClose }) {
  const [pageNumber, setPageNumber] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [imageUrl, setImageUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    if (!documentItem) return;
    setPageNumber(1);
    setTotalPages(Math.max(1, Number(documentItem.page_count || 1)));
    setError("");
  }, [documentItem]);

  useEffect(() => {
    if (!documentItem) return undefined;
    function onKey(e) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [documentItem, onClose]);

  const loadPage = useCallback(async (doc, page) => {
    let activeUrl = "";
    setIsLoading(true);
    setError("");
    try {
      const [metaRes, blob] = await Promise.all([
        getEditingDocumentMetadata(doc.id).catch(() => null),
        getEditingPagePreview(doc.id, { pageNumber: page, dpi: 135 }),
      ]);
      if (metaRes?.page_count) {
        setTotalPages(metaRes.page_count);
      }
      activeUrl = URL.createObjectURL(blob);
      setImageUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return activeUrl;
      });
    } catch (err) {
      setError(err?.message || "Unable to render PDF page preview.");
    } finally {
      setIsLoading(false);
    }
    return activeUrl;
  }, []);

  useEffect(() => {
    if (!documentItem) {
      setImageUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return "";
      });
      return undefined;
    }

    if (
      documentItem.mime_type &&
      documentItem.mime_type !== "application/pdf"
    ) {
      setError(
        `In-browser preview is only supported for PDF files (this file is ${documentItem.mime_type}). Download it to view locally.`
      );
      setIsLoading(false);
      return undefined;
    }

    let cancelled = false;
    loadPage(documentItem, pageNumber).then((url) => {
      if (cancelled && url) {
        URL.revokeObjectURL(url);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [documentItem, pageNumber, loadPage]);

  async function handleDownload() {
    if (!documentItem || isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadDocument(documentItem.id, documentItem.original_filename);
    } catch (err) {
      setError(err?.message || "Unable to download document.");
    } finally {
      setIsDownloading(false);
    }
  }

  if (!documentItem) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-preview-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="pdf-preview-modal-title"
                className="truncate text-base font-bold text-slate-900"
                title={documentItem.original_filename}
              >
                {documentItem.original_filename}
              </h2>
              <p className="text-xs text-slate-500">
                Page {pageNumber} of {totalPages}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDownloading}
              onClick={handleDownload}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download</span>
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF preview"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex min-h-[380px] flex-1 items-center justify-center overflow-y-auto bg-slate-100 p-6">
          {isLoading ? (
            <div className="flex flex-col items-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" aria-hidden="true" />
              <span>Rendering page {pageNumber}...</span>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex max-w-md items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : (
            imageUrl && (
              <img
                src={imageUrl}
                alt={`Preview of page ${pageNumber} of ${documentItem.original_filename}`}
                className="max-h-[68vh] w-auto rounded-lg border border-slate-300 bg-white object-contain shadow-sm"
              />
            )
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-white px-6 py-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pageNumber <= 1 || isLoading}
              onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Prev Page</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pageNumber >= totalPages || isLoading}
              onClick={() => setPageNumber((p) => Math.min(totalPages, p + 1))}
            >
              <span>Next Page</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
