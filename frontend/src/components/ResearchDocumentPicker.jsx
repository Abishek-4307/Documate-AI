import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  UploadCloud,
  X,
} from "lucide-react";
import {
  listDocuments,
  uploadMultiplePdfs,
  uploadSinglePdf,
} from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";
import Button from "./Button";
import UploadZone from "./UploadZone";

const MAX_SESSION_DOCUMENTS = 10;
const MIN_CREATE_DOCUMENTS = 2;

const UPLOAD_CONFIG = {
  name: "PDF Upload",
  accept: ".pdf,application/pdf",
  allowedExtensions: [".pdf"],
  formatLabel: "PDF (.pdf)",
  multiple: true,
  maxFiles: 10,
  maxSizeMB: 25,
};

export default function ResearchDocumentPicker({
  mode = "create", // "create" | "attach"
  existingDocumentIds = [],
  isSubmitting = false,
  submitError = "",
  onCancel,
  onConfirm,
}) {
  const [documents, setDocuments] = useState([]);
  const [isLoadingDocs, setIsLoadingDocs] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const [sessionTitle, setSessionTitle] = useState("");
  const [selectedDocs, setSelectedDocs] = useState([]);
  const [validationError, setValidationError] = useState("");

  const [showUploader, setShowUploader] = useState(false);
  const [uploadErrors, setUploadErrors] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const existingSet = useMemo(
    () => new Set(existingDocumentIds),
    [existingDocumentIds]
  );

  const remainingCapacity =
    mode === "attach"
      ? Math.max(0, MAX_SESSION_DOCUMENTS - existingSet.size)
      : MAX_SESSION_DOCUMENTS;

  const selectedIdSet = useMemo(
    () => new Set(selectedDocs.map((d) => d.id)),
    [selectedDocs]
  );

  const fetchDocs = useCallback(async () => {
    setIsLoadingDocs(true);
    setLoadError("");
    try {
      const data = await listDocuments({ page: 1, pageSize: 100 });
      const pdfs = (data?.items || []).filter(
        (doc) =>
          (!doc.mime_type || doc.mime_type === "application/pdf") &&
          (!doc.original_filename ||
            doc.original_filename.toLowerCase().endsWith(".pdf"))
      );
      setDocuments(pdfs);
    } catch (err) {
      setLoadError(err?.message || "Unable to load your uploaded PDF documents.");
    } finally {
      setIsLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) =>
      (d.original_filename || "").toLowerCase().includes(q)
    );
  }, [documents, searchQuery]);

  function handleToggleDocument(doc) {
    setValidationError("");
    if (mode === "attach" && existingSet.has(doc.id)) {
      setValidationError(
        `"${doc.original_filename}" is already attached to this research session.`
      );
      return;
    }

    if (selectedIdSet.has(doc.id)) {
      setSelectedDocs((prev) => prev.filter((item) => item.id !== doc.id));
      return;
    }

    if (selectedDocs.length >= remainingCapacity) {
      setValidationError(
        mode === "attach"
          ? `A research session supports at most ${MAX_SESSION_DOCUMENTS} documents (${remainingCapacity} slot(s) remaining).`
          : `You can select at most ${MAX_SESSION_DOCUMENTS} PDF documents per research session.`
      );
      return;
    }

    setSelectedDocs((prev) => [...prev, doc]);
  }

  function handleRemoveSelected(docId) {
    setValidationError("");
    setSelectedDocs((prev) => prev.filter((item) => item.id !== docId));
  }

  async function handleInlineUpload(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      UPLOAD_CONFIG
    );
    setUploadErrors(errors);
    if (acceptedFiles.length === 0) return;

    setIsUploading(true);
    setUploadProgress(0);
    setValidationError("");
    try {
      const newlyUploaded = [];
      if (acceptedFiles.length === 1) {
        const doc = await uploadSinglePdf(acceptedFiles[0], setUploadProgress);
        newlyUploaded.push(doc);
      } else {
        const resp = await uploadMultiplePdfs(acceptedFiles, setUploadProgress);
        const created = (resp.results || [])
          .filter((item) => item.success && item.document)
          .map((item) => item.document);
        const failed = (resp.results || [])
          .filter((item) => !item.success)
          .map((item) => `${item.filename}: ${item.error}`);
        if (failed.length > 0) {
          setUploadErrors(failed);
        }
        newlyUploaded.push(...created);
      }

      if (newlyUploaded.length > 0) {
        setDocuments((prev) => {
          const seen = new Set(prev.map((d) => d.id));
          return [...newlyUploaded.filter((d) => !seen.has(d.id)), ...prev];
        });
        setSelectedDocs((prev) => {
          const next = [...prev];
          const nextIds = new Set(next.map((d) => d.id));
          for (const doc of newlyUploaded) {
            if (
              !nextIds.has(doc.id) &&
              !(mode === "attach" && existingSet.has(doc.id)) &&
              next.length < remainingCapacity
            ) {
              next.push(doc);
              nextIds.add(doc.id);
            }
          }
          return next;
        });
        setShowUploader(false);
      }
    } catch (err) {
      setUploadErrors([err?.message || "PDF upload failed. Please try again."]);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  }

  function handleConfirm() {
    if (isSubmitting) return;
    if (mode === "create" && selectedDocs.length < MIN_CREATE_DOCUMENTS) {
      setValidationError(
        `Select at least ${MIN_CREATE_DOCUMENTS} distinct PDF documents (up to ${MAX_SESSION_DOCUMENTS}) to start a research session.`
      );
      return;
    }
    if (mode === "attach" && selectedDocs.length === 0) {
      setValidationError("Select at least 1 additional PDF document to attach.");
      return;
    }
    if (selectedDocs.length > remainingCapacity) {
      setValidationError(
        `Selection exceeds the maximum of ${MAX_SESSION_DOCUMENTS} documents per session.`
      );
      return;
    }

    onConfirm?.({
      title: sessionTitle.trim() || null,
      documentIds: selectedDocs.map((d) => d.id),
      documents: selectedDocs,
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="research-doc-picker-title"
      onClick={onCancel}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="research-doc-picker-title"
              className="text-lg font-bold text-slate-900"
            >
              {mode === "create"
                ? "New Multi-Document Research Session"
                : "Attach PDFs to Research Session"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {mode === "create"
                ? `Choose ${MIN_CREATE_DOCUMENTS} to ${MAX_SESSION_DOCUMENTS} distinct PDFs from your library or upload new files.`
                : `Add additional owned PDFs (${remainingCapacity} of ${MAX_SESSION_DOCUMENTS} slot(s) remaining).`}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close document picker"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {mode === "create" && (
            <div>
              <label
                htmlFor="research-session-title-input"
                className="block text-xs font-semibold tracking-wide text-slate-700 uppercase"
              >
                Session Title (Optional)
              </label>
              <input
                id="research-session-title-input"
                type="text"
                maxLength={200}
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                placeholder="e.g., Q4 Financial & Vendor Risk Review"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus:outline-none"
              />
            </div>
          )}

          {/* Selected PDFs Summary Strip */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Selected PDFs (
                {mode === "create"
                  ? `${selectedDocs.length} / ${MAX_SESSION_DOCUMENTS}`
                  : `${existingSet.size + selectedDocs.length} / ${MAX_SESSION_DOCUMENTS} total`}
                )
              </span>
              {selectedDocs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setValidationError("");
                    setSelectedDocs([]);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-rose-600"
                >
                  Clear selection
                </button>
              )}
            </div>

            {selectedDocs.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                {mode === "create"
                  ? `No PDFs selected yet. Pick at least ${MIN_CREATE_DOCUMENTS} documents below.`
                  : "No new PDFs queued to attach yet."}
              </p>
            ) : (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {selectedDocs.map((doc) => (
                  <span
                    key={doc.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
                    <span className="max-w-[200px] truncate">{doc.original_filename}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSelected(doc.id)}
                      aria-label={`Remove ${doc.original_filename}`}
                      className="rounded p-0.5 text-blue-600 hover:bg-blue-100 hover:text-blue-900"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {(validationError || submitError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{validationError || submitError}</span>
            </div>
          )}

          {/* Filter & Upload Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter your PDFs by filename..."
                aria-label="Filter your PDFs by filename"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={fetchDocs}
                disabled={isLoadingDocs}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingDocs ? "animate-spin" : ""}`}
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
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <UploadZone
                accept={UPLOAD_CONFIG.accept}
                formatLabel={UPLOAD_CONFIG.formatLabel}
                multiple
                maxSizeMB={UPLOAD_CONFIG.maxSizeMB}
                maxFiles={10}
                onFilesSelected={handleInlineUpload}
                validationErrors={uploadErrors}
              />
              {isUploading && (
                <div className="mt-2 text-xs font-semibold text-blue-700">
                  Uploading PDF... {uploadProgress}%
                </div>
              )}
            </div>
          )}

          {/* Available Documents List */}
          {isLoadingDocs ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              <span>Loading your PDFs...</span>
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              <span>{loadError}</span>
              <Button type="button" variant="outline" size="sm" onClick={fetchDocs}>
                Retry
              </Button>
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                {documents.length === 0
                  ? "No uploaded PDF documents available yet."
                  : "No uploaded PDFs match your filter."}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Upload PDFs directly above or select from your existing library.
              </p>
            </div>
          ) : (
            <ul className="grid max-h-64 grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2">
              {filteredDocuments.map((doc) => {
                const isAlreadyInSession = mode === "attach" && existingSet.has(doc.id);
                const isSelected = selectedIdSet.has(doc.id);

                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      disabled={isAlreadyInSession}
                      onClick={() => handleToggleDocument(doc)}
                      aria-pressed={isSelected}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-all ${
                        isAlreadyInSession
                          ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                          : isSelected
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
                            {isAlreadyInSession ? " • Already attached" : ""}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                          isAlreadyInSession
                            ? "bg-slate-200 text-slate-500"
                            : isSelected
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {isSelected || isAlreadyInSession ? (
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

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50/60 px-6 py-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleConfirm}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>
                  {mode === "create" ? "Creating Session..." : "Attaching PDFs..."}
                </span>
              </>
            ) : mode === "create" ? (
              `Create Research Session (${selectedDocs.length})`
            ) : (
              `Attach Selected (${selectedDocs.length})`
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
