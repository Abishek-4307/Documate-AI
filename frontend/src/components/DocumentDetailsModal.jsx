import { useEffect } from "react";
import { Download, FileText, X } from "lucide-react";
import Button from "./Button";
import { formatFileSize } from "../utils/fileValidation";

export default function DocumentDetailsModal({
  documentItem,
  onClose,
  onDownload,
  isDownloading = false,
}) {
  useEffect(() => {
    if (!documentItem) return;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [documentItem, onClose]);

  if (!documentItem) {
    return null;
  }

  const uploadedDate = documentItem.created_at
    ? new Date(documentItem.created_at).toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="document-details-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <FileText className="h-6 w-6" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <span className="inline-block rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                Document Details
              </span>
              <h2
                id="document-details-title"
                className="mt-1 truncate text-lg font-bold text-slate-900"
                title={documentItem.original_filename}
              >
                {documentItem.original_filename}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document details"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <dl className="mt-6 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 px-4 text-sm">
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-slate-500">Filename</dt>
            <dd className="max-w-[260px] truncate font-medium text-slate-900">
              {documentItem.original_filename}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-slate-500">File Size</dt>
            <dd className="font-medium text-slate-900">
              {formatFileSize(documentItem.file_size)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-slate-500">Page Count</dt>
            <dd className="font-medium text-slate-900">
              {documentItem.page_count}{" "}
              {documentItem.page_count === 1 ? "page" : "pages"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-slate-500">MIME Type</dt>
            <dd className="font-mono text-xs text-slate-700">
              {documentItem.mime_type}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-slate-500">Uploaded On</dt>
            <dd className="font-medium text-slate-900">{uploadedDate}</dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={isDownloading}
            onClick={() => onDownload(documentItem)}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>
              {isDownloading
                ? "Downloading..."
                : documentItem.mime_type === "application/pdf" ||
                    !documentItem.mime_type
                  ? "Download PDF"
                  : "Download File"}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
