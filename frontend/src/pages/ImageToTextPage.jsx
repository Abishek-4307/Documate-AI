import { useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  ScanSearch,
  Trash2,
} from "lucide-react";
import Button from "../components/Button";
import OcrOptionsPanel, {
  downloadExtractedText,
} from "../components/OcrOptionsPanel";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import { ocrImageFile } from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";

const IMAGE_UPLOAD_CONFIG = {
  name: "Image to Text",
  accept:
    ".png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,image/png,image/jpeg,image/tiff,image/bmp,image/webp",
  allowedExtensions: [".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"],
  formatLabel: "PNG, JPG, TIFF, BMP, WEBP",
  multiple: false,
  maxFiles: 1,
  maxSizeMB: 25,
};

export default function ImageToTextPage() {
  const [imageFile, setImageFile] = useState(null);
  const [fileErrors, setFileErrors] = useState([]);

  const [language, setLanguage] = useState("eng");
  const [preprocess, setPreprocess] = useState(true);
  const [enhanceContrast, setEnhanceContrast] = useState(false);
  const [deskew, setDeskew] = useState(false);
  const [denoise, setDenoise] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  function handleFilesSelected(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      IMAGE_UPLOAD_CONFIG
    );
    setFileErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setImageFile(acceptedFiles[0]);
    }
  }

  async function handleCopy() {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!imageFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResult(null);

    const formData = new FormData();
    formData.append("file", imageFile);
    formData.append("language", language);
    formData.append("preprocess", String(preprocess));
    formData.append("deskew", String(deskew));
    formData.append("enhance_contrast", String(enhanceContrast));
    formData.append("denoise", String(denoise));

    try {
      const response = await ocrImageFile(formData);
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to recognize text from this image.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="OCR & Document Scanning"
        title="Image to Text"
        description="Upload PNG, JPG, TIFF, BMP, or WEBP scans and extract editable text using DocuMate AI OCR."
        backTo="/tools"
        icon={<ImageIcon className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        {imageFile ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <ImageIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {imageFile.name}
                </p>
                <p className="text-xs text-slate-500">
                  {formatFileSize(imageFile.size)}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setImageFile(null);
                setResult(null);
                setError("");
              }}
              disabled={isProcessing}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Remove</span>
            </Button>
          </div>
        ) : (
          <UploadZone
            accept={IMAGE_UPLOAD_CONFIG.accept}
            formatLabel={IMAGE_UPLOAD_CONFIG.formatLabel}
            multiple={false}
            maxSizeMB={IMAGE_UPLOAD_CONFIG.maxSizeMB}
            maxFiles={1}
            onFilesSelected={handleFilesSelected}
            validationErrors={fileErrors}
          />
        )}

        {imageFile && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <OcrOptionsPanel
              language={language}
              onLanguageChange={setLanguage}
              showDpi={false}
              preprocess={preprocess}
              onPreprocessChange={setPreprocess}
              enhanceContrast={enhanceContrast}
              onEnhanceContrastChange={setEnhanceContrast}
              deskew={deskew}
              onDeskewChange={setDeskew}
              denoise={denoise}
              onDenoiseChange={setDenoise}
              disabled={isProcessing}
            />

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

            <div className="flex justify-end">
              <Button type="submit" disabled={isProcessing}>
                {isProcessing ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Extracting Text...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="h-4 w-4" aria-hidden="true" />
                    <span>Extract Text</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && (
          <div className="mt-6 space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-emerald-950">
                  Extracted Text — {result.filename}
                </h2>
                <p className="mt-0.5 text-xs text-emerald-900">
                  {result.image_format} ({result.width}×{result.height}px) •{" "}
                  {result.line_count} line(s) • Engine:{" "}
                  <strong>{result.engine_used}</strong> ({result.language})
                  {result.average_confidence != null
                    ? ` • Confidence: ${Math.round(result.average_confidence * 100)}%`
                    : ""}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopy}
                  disabled={!result.text}
                >
                  {copied ? (
                    <Check
                      className="h-4 w-4 text-emerald-600"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{copied ? "Copied" : "Copy Text"}</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!result.text}
                  onClick={() =>
                    downloadExtractedText(
                      result.text,
                      `${result.filename.replace(/\.[^.]+$/, "")}_ocr.txt`
                    )
                  }
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download .txt</span>
                </Button>
              </div>
            </div>

            {result.text ? (
              <textarea
                readOnly
                aria-label="Extracted OCR text"
                value={result.text}
                rows={8}
                className="w-full rounded-xl border border-emerald-200 bg-white p-4 font-mono text-xs text-slate-900 focus:outline-none"
              />
            ) : (
              <p className="rounded-xl bg-white p-4 text-xs text-slate-500 italic">
                No recognizable text detected in this image.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
