import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FolderKanban,
  UploadCloud,
} from "lucide-react";
import Button from "../components/Button";
import FileList from "../components/FileList";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import { uploadMultiplePdfs, uploadSinglePdf } from "../services/api";
import { validateSelectedFiles } from "../utils/fileValidation";

const UPLOAD_CONFIG = {
  name: "Upload PDF",
  accept: ".pdf,application/pdf",
  allowedExtensions: [".pdf"],
  formatLabel: "PDF (.pdf)",
  multiple: true,
  maxFiles: 10,
  maxSizeMB: 25,
};

export default function UploadPdfPage() {
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadResults, setUploadResults] = useState([]);
  const [uploadError, setUploadError] = useState("");

  function handleFilesSelected(fileList) {
    setUploadError("");
    setUploadResults([]);
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      selectedFiles,
      UPLOAD_CONFIG
    );
    setValidationErrors(errors);

    if (acceptedFiles.length > 0) {
      setSelectedFiles((prev) => [...prev, ...acceptedFiles]);
    }
  }

  function handleRemoveFile(indexToRemove) {
    setValidationErrors([]);
    setSelectedFiles((prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    );
  }

  function handleClearAll() {
    setValidationErrors([]);
    setSelectedFiles([]);
  }

  async function handleUpload() {
    if (selectedFiles.length === 0 || isUploading) {
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);
    setUploadError("");
    setValidationErrors([]);
    setUploadResults([]);

    try {
      if (selectedFiles.length === 1) {
        const doc = await uploadSinglePdf(selectedFiles[0], setUploadProgress);
        setUploadProgress(100);
        setUploadResults([
          {
            filename: doc.original_filename,
            success: true,
            document: doc,
            error: null,
          },
        ]);
        setSelectedFiles([]);
      } else {
        const response = await uploadMultiplePdfs(
          selectedFiles,
          setUploadProgress
        );
        setUploadProgress(100);
        setUploadResults(response.results || []);
        if (response.uploaded_count > 0) {
          setSelectedFiles([]);
        }
      }
    } catch (err) {
      setUploadError(
        err.message || "Upload failed. Please verify your PDF and try again."
      );
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="Document Workspace"
        title="Upload PDF Documents"
        description="Securely upload single or multiple PDF files to your DocuMate AI library. Every file is verified and stored privately for your account."
        icon={<UploadCloud className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <UploadZone
          accept={UPLOAD_CONFIG.accept}
          formatLabel={UPLOAD_CONFIG.formatLabel}
          multiple={UPLOAD_CONFIG.multiple}
          maxSizeMB={UPLOAD_CONFIG.maxSizeMB}
          maxFiles={UPLOAD_CONFIG.maxFiles}
          onFilesSelected={handleFilesSelected}
          validationErrors={validationErrors}
        />

        <div className="mt-6">
          <FileList
            files={selectedFiles}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
            emptyMessage="No PDF files queued yet. Drag and drop or browse to select up to 10 PDFs."
          />
        </div>

        {isUploading && (
          <div
            role="progressbar"
            aria-valuenow={uploadProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="PDF upload progress"
            className="mt-6 rounded-2xl border border-blue-200 bg-blue-50/60 p-5"
          >
            <div className="flex items-center justify-between text-sm font-semibold text-blue-900">
              <span>Uploading and validating PDFs...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-blue-100">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {uploadError && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{uploadError}</span>
          </div>
        )}

        {uploadResults.length > 0 && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Upload Results
              </h2>
              <Button to="/documents" variant="outline" size="sm">
                <FolderKanban className="h-4 w-4" aria-hidden="true" />
                <span>Go to My Documents</span>
              </Button>
            </div>

            <ul className="mt-4 space-y-2.5">
              {uploadResults.map((item, idx) => (
                <li
                  key={`${item.filename}-${idx}`}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-sm ${
                    item.success
                      ? "border-emerald-200 bg-emerald-50/80 text-emerald-900"
                      : "border-rose-200 bg-rose-50/80 text-rose-900"
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {item.success ? (
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{item.filename}</p>
                      <p className="text-xs opacity-90">
                        {item.success
                          ? `Saved (${item.document?.page_count} ${
                              item.document?.page_count === 1 ? "page" : "pages"
                            })`
                          : item.error || "Upload failed."}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <Button to="/documents" variant="ghost" size="md">
            <span>View My Documents</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={selectedFiles.length === 0 || isUploading}
            onClick={handleUpload}
          >
            {isUploading
              ? "Uploading..."
              : selectedFiles.length > 1
                ? `Upload ${selectedFiles.length} PDFs`
                : "Upload PDF"}
          </Button>
        </div>
      </div>
    </div>
  );
}
