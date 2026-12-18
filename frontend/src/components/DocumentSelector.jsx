import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import {
  listDocuments,
  uploadMultiplePdfs,
  uploadSinglePdf,
} from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";
import Button from "./Button";
import UploadZone from "./UploadZone";

const INLINE_UPLOAD_CONFIG = {
  name: "PDF Upload",
  accept: ".pdf,application/pdf",
  allowedExtensions: [".pdf"],
  formatLabel: "PDF (.pdf)",
  multiple: true,
  maxFiles: 10,
  maxSizeMB: 25,
};

export default function DocumentSelector({
  multiple = false,
  selectedIds = [],
  onSelectSingle,
  onAddDocument,
}) {
  const [documents, setDocuments] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [showUploader, setShowUploader] = useState(false);
  const [uploadErrors, setUploadErrors] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const fetchDocs = useCallback(async () => {
    setIsLoading(true);
    setLoadError("");
    try {
      const data = await listDocuments({ page: 1, pageSize: 100 });
      const pdfDocs = (data.items || []).filter(
        (doc) =>
          (!doc.mime_type || doc.mime_type === "application/pdf") &&
          (!doc.original_filename ||
            doc.original_filename.toLowerCase().endsWith(".pdf"))
      );
      setDocuments(pdfDocs);
    } catch (err) {
      setLoadError(err.message || "Unable to load your uploaded PDFs.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  async function handleInlineUpload(fileList) {
    const config = {
      ...INLINE_UPLOAD_CONFIG,
      multiple,
      maxFiles: multiple ? 10 : 1,
    };
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      config
    );
    setUploadErrors(errors);
    if (acceptedFiles.length === 0) return;

    setIsUploading(true);
    setUploadProgress(0);
    try {
      if (acceptedFiles.length === 1) {
        const doc = await uploadSinglePdf(acceptedFiles[0], setUploadProgress);
        setDocuments((prev) => [doc, ...prev]);
        if (multiple) {
          onAddDocument?.(doc);
        } else {
          onSelectSingle?.(doc);
        }
        setShowUploader(false);
      } else {
        const resp = await uploadMultiplePdfs(acceptedFiles, setUploadProgress);
        const created = (resp.results || [])
          .filter((item) => item.success && item.document)
          .map((item) => item.document);
        const failedMsgs = (resp.results || [])
          .filter((item) => !item.success)
          .map((item) => `${item.filename}: ${item.error}`);

        if (failedMsgs.length > 0) {
          setUploadErrors(failedMsgs);
        }
        if (created.length > 0) {
          setDocuments((prev) => [...created, ...prev]);
          if (multiple) {
            created.forEach((doc) => onAddDocument?.(doc));
          } else {
            onSelectSingle?.(created[0]);
          }
          if (failedMsgs.length === 0) {
            setShowUploader(false);
          }
        }
      }
    } catch (err) {
      setUploadErrors([err.message || "Upload failed. Please try again."]);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            {multiple
              ? "Select PDFs from My Documents"
              : "Select a PDF from My Documents"}
          </h2>
          <p className="text-xs text-slate-500">
            Choose an existing PDF or upload a new one directly here.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={fetchDocs}
            disabled={isLoading}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setUploadErrors([]);
              setShowUploader((prev) => !prev);
            }}
          >
            <UploadCloud className="h-4 w-4" aria-hidden="true" />
            <span>{showUploader ? "Hide Uploader" : "Upload New PDF"}</span>
          </Button>
        </div>
      </div>

      {showUploader && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
          <UploadZone
            accept={INLINE_UPLOAD_CONFIG.accept}
            formatLabel={INLINE_UPLOAD_CONFIG.formatLabel}
            multiple={multiple}
            maxSizeMB={INLINE_UPLOAD_CONFIG.maxSizeMB}
            maxFiles={multiple ? 10 : 1}
            onFilesSelected={handleInlineUpload}
            validationErrors={uploadErrors}
          />
          {isUploading && (
            <div className="mt-3 text-xs font-semibold text-blue-700">
              Uploading PDF... {uploadProgress}%
            </div>
          )}
        </div>
      )}

      <div className="mt-4">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading your PDFs...</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              {loadError}
            </span>
            <Button variant="outline" size="sm" onClick={fetchDocs}>
              Retry
            </Button>
          </div>
        ) : documents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              No uploaded PDFs found in your account yet.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Click &ldquo;Upload New PDF&rdquo; above to add a document right now.
            </p>
          </div>
        ) : (
          <ul className="grid max-h-72 grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2">
            {documents.map((doc) => {
              const isSelected = selectedIds.includes(doc.id);
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (multiple) {
                        onAddDocument?.(doc);
                      } else {
                        onSelectSingle?.(doc);
                      }
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-all ${
                      isSelected
                        ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/20"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {doc.original_filename}
                        </p>
                        <p className="text-xs text-slate-500">
                          {doc.page_count}{" "}
                          {doc.page_count === 1 ? "page" : "pages"} •{" "}
                          {formatFileSize(doc.file_size)}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                        isSelected
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {isSelected ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
