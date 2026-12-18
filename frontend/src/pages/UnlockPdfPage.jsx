import { useState } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  FileText,
  Info,
  Loader2,
  Trash2,
  Unlock,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import { unlockPdf } from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";

const MAX_PASSWORD_BYTES = 127;

const DIRECT_UPLOAD_CONFIG = {
  name: "Unlock PDF",
  accept: ".pdf,application/pdf",
  allowedExtensions: [".pdf"],
  formatLabel: "PDF (.pdf)",
  multiple: false,
  maxFiles: 1,
  maxSizeMB: 25,
};

function getUtf8ByteLength(value) {
  return new TextEncoder().encode(value).length;
}

export default function UnlockPdfPage() {
  const [sourceMode, setSourceMode] = useState("upload");
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [fileErrors, setFileErrors] = useState([]);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [outputFilename, setOutputFilename] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  function handleModeChange(nextMode) {
    setSourceMode(nextMode);
    setError("");
    setFileErrors([]);
    setResult(null);
  }

  function handleSelectStoredDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  function handleFilesSelected(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      DIRECT_UPLOAD_CONFIG
    );
    setFileErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setUploadedFile(acceptedFiles[0]);
    }
  }

  function handleRemoveUploadedFile() {
    setUploadedFile(null);
    setFileErrors([]);
    setError("");
    setResult(null);
  }

  function validateForm() {
    if (sourceMode === "stored" && !selectedDoc) {
      return "Please select an encrypted PDF from My Documents.";
    }
    if (sourceMode === "upload" && !uploadedFile) {
      return "Please select an encrypted PDF file to upload.";
    }
    if (!password) {
      return "Please enter the password for the encrypted PDF.";
    }
    if (getUtf8ByteLength(password) > MAX_PASSWORD_BYTES) {
      return `Password cannot exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes.`;
    }
    return "";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    setError("");
    setResult(null);

    const formData = new FormData();
    formData.append("password", password);
    if (sourceMode === "stored" && selectedDoc) {
      formData.append("document_id", selectedDoc.id);
    } else if (sourceMode === "upload" && uploadedFile) {
      formData.append("file", uploadedFile);
    }
    if (outputFilename.trim()) {
      formData.append("output_filename", outputFilename.trim());
    }

    try {
      const response = await unlockPdf(formData);
      setResult(response);
    } catch (err) {
      setError(
        err.message ||
          "Unable to unlock PDF. Check the password and file validity."
      );
    } finally {
      setPassword("");
      setShowPassword(false);
      setIsSubmitting(false);
    }
  }

  const hasActiveSource =
    (sourceMode === "stored" && Boolean(selectedDoc)) ||
    (sourceMode === "upload" && Boolean(uploadedFile));

  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.unlocked_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="Unlock PDF"
        description="Decrypt an authorized password-protected PDF from My Documents or upload an encrypted PDF directly."
        backTo="/tools"
        icon={<Unlock className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <div
          role="tablist"
          aria-label="Unlock PDF input source"
          className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "upload"}
            onClick={() => handleModeChange("upload")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              sourceMode === "upload"
                ? "bg-white text-blue-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Upload Encrypted PDF
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "stored"}
            onClick={() => handleModeChange("stored")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              sourceMode === "stored"
                ? "bg-white text-blue-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            From My Documents
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs leading-relaxed text-blue-900">
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
            aria-hidden="true"
          />
          <p>
            Authorized decryption requires the valid PDF password. Direct upload
            supports encrypted PDFs up to 25 MB that cannot be pre-uploaded via
            standard document upload. The unlocked copy is saved as a new PDF
            without altering the source file.
          </p>
        </div>

        <div className="mt-6">
          {sourceMode === "stored" ? (
            <DocumentSelector
              multiple={false}
              selectedIds={selectedDoc ? [selectedDoc.id] : []}
              onSelectSingle={handleSelectStoredDoc}
            />
          ) : uploadedFile ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {uploadedFile.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatFileSize(uploadedFile.size)}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRemoveUploadedFile}
                disabled={isSubmitting}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Remove File</span>
              </Button>
            </div>
          ) : (
            <UploadZone
              accept={DIRECT_UPLOAD_CONFIG.accept}
              formatLabel={DIRECT_UPLOAD_CONFIG.formatLabel}
              multiple={false}
              maxSizeMB={DIRECT_UPLOAD_CONFIG.maxSizeMB}
              maxFiles={1}
              onFilesSelected={handleFilesSelected}
              validationErrors={fileErrors}
            />
          )}
        </div>

        {hasActiveSource && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Enter PDF Password
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Target:{" "}
                <span className="font-medium text-slate-800">
                  {sourceMode === "stored"
                    ? selectedDoc.original_filename
                    : uploadedFile.name}
                </span>
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="unlock-pdf-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  PDF Password <span className="text-rose-600">*</span>
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="unlock-pdf-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter user or owner password"
                    disabled={isSubmitting}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword ? "Hide PDF password" : "Show PDF password"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="unlock-output-filename"
                  className="block text-sm font-medium text-slate-700"
                >
                  Output Filename{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="unlock-output-filename"
                  type="text"
                  maxLength={255}
                  value={outputFilename}
                  onChange={(event) => setOutputFilename(event.target.value)}
                  placeholder="e.g. document_unlocked.pdf"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-slate-500">
                Password is cleared immediately after unlocking completes or fails.
              </p>

              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Unlocking PDF...</span>
                  </>
                ) : (
                  <>
                    <Unlock className="h-4 w-4" aria-hidden="true" />
                    <span>Unlock PDF</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && resultDoc && (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-sm font-medium text-slate-800">
              {result.message}
            </div>
            <OrganizationResultCard
              title="Unlocked PDF Ready"
              documents={[resultDoc]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
