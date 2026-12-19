import { useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  ScanSearch,
  Trash2,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OcrOptionsPanel, {
  downloadExtractedText,
} from "../components/OcrOptionsPanel";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import { ocrStoredPdf, ocrUploadedPdf } from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";

const PDF_UPLOAD_CONFIG = {
  name: "OCR PDF",
  accept: ".pdf,application/pdf",
  allowedExtensions: [".pdf"],
  formatLabel: "PDF (.pdf)",
  multiple: false,
  maxFiles: 1,
  maxSizeMB: 25,
};

const SOURCE_BADGES = {
  ocr: { label: "OCR Extracted", cls: "bg-blue-100 text-blue-800" },
  digital_text: { label: "Embedded Digital Text", cls: "bg-emerald-100 text-emerald-800" },
  empty: { label: "Blank / No Text", cls: "bg-slate-100 text-slate-600" },
};

export default function OcrPdfPage() {
  const [inputMode, setInputMode] = useState("stored");
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [uploadedPdf, setUploadedPdf] = useState(null);
  const [fileErrors, setFileErrors] = useState([]);

  const [language, setLanguage] = useState("eng");
  const [dpi, setDpi] = useState(200);
  const [forceOcr, setForceOcr] = useState(false);
  const [pageRanges, setPageRanges] = useState("");
  const [preprocess, setPreprocess] = useState(true);
  const [enhanceContrast, setEnhanceContrast] = useState(false);
  const [deskew, setDeskew] = useState(false);
  const [denoise, setDenoise] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copiedKey, setCopiedKey] = useState("");

  function handleModeSwitch(mode) {
    setInputMode(mode);
    setError("");
    setFileErrors([]);
    setResult(null);
  }

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  function handlePdfFilesSelected(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      PDF_UPLOAD_CONFIG
    );
    setFileErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setUploadedPdf(acceptedFiles[0]);
    }
  }

  async function handleCopy(text, key) {
    try {
      await navigator.clipboard.writeText(text || "");
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? "" : curr)), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isProcessing) return;

    if (inputMode === "stored" && !selectedDoc) {
      setError("Please select a PDF document from My Documents.");
      return;
    }
    if (inputMode === "upload" && !uploadedPdf) {
      setError("Please select a PDF file to upload for OCR.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setResult(null);

    try {
      let response;
      if (inputMode === "stored") {
        response = await ocrStoredPdf({
          document_id: selectedDoc.id,
          language,
          force_ocr: forceOcr,
          dpi,
          preprocess,
          deskew,
          enhance_contrast: enhanceContrast,
          denoise,
          page_ranges: pageRanges.trim() ? pageRanges.trim() : null,
        });
      } else {
        const formData = new FormData();
        formData.append("file", uploadedPdf);
        formData.append("language", language);
        formData.append("force_ocr", String(forceOcr));
        formData.append("dpi", String(dpi));
        formData.append("preprocess", String(preprocess));
        formData.append("deskew", String(deskew));
        formData.append("enhance_contrast", String(enhanceContrast));
        formData.append("denoise", String(denoise));
        if (pageRanges.trim()) {
          formData.append("page_ranges", pageRanges.trim());
        }
        response = await ocrUploadedPdf(formData);
      }
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to extract OCR text from this PDF.");
    } finally {
      setIsProcessing(false);
    }
  }

  const hasSource =
    (inputMode === "stored" && Boolean(selectedDoc)) ||
    (inputMode === "upload" && Boolean(uploadedPdf));

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="OCR & Document Scanning"
        title="OCR PDF"
        description="Extract text page by page from scanned or mixed digital/scanned PDF documents with automatic digital text preservation."
        backTo="/tools"
        icon={<ScanSearch className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div
          role="tablist"
          aria-label="OCR PDF input source"
          className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === "stored"}
            onClick={() => handleModeSwitch("stored")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              inputMode === "stored"
                ? "bg-white text-blue-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            From My Documents
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === "upload"}
            onClick={() => handleModeSwitch("upload")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              inputMode === "upload"
                ? "bg-white text-blue-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Upload PDF Directly
          </button>
        </div>

        <div className="mt-6">
          {inputMode === "stored" ? (
            <DocumentSelector
              multiple={false}
              selectedIds={selectedDoc ? [selectedDoc.id] : []}
              onSelectSingle={handleSelectDoc}
            />
          ) : uploadedPdf ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {uploadedPdf.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatFileSize(uploadedPdf.size)}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUploadedPdf(null)}
                disabled={isProcessing}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Remove</span>
              </Button>
            </div>
          ) : (
            <UploadZone
              accept={PDF_UPLOAD_CONFIG.accept}
              formatLabel={PDF_UPLOAD_CONFIG.formatLabel}
              multiple={false}
              maxSizeMB={PDF_UPLOAD_CONFIG.maxSizeMB}
              maxFiles={1}
              onFilesSelected={handlePdfFilesSelected}
              validationErrors={fileErrors}
            />
          )}
        </div>

        {hasSource && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                OCR Settings (
                {inputMode === "stored"
                  ? selectedDoc.original_filename
                  : uploadedPdf.name}
                )
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Pages with existing embedded digital text are reused
                automatically unless Force Full OCR is enabled.
              </p>
            </div>

            <OcrOptionsPanel
              language={language}
              onLanguageChange={setLanguage}
              dpi={dpi}
              onDpiChange={setDpi}
              preprocess={preprocess}
              onPreprocessChange={setPreprocess}
              enhanceContrast={enhanceContrast}
              onEnhanceContrastChange={setEnhanceContrast}
              deskew={deskew}
              onDeskewChange={setDeskew}
              denoise={denoise}
              onDenoiseChange={setDenoise}
              disabled={isProcessing}
            >
              <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={forceOcr}
                    onChange={(event) => setForceOcr(event.target.checked)}
                    disabled={isProcessing}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      Force full OCR
                    </strong>{" "}
                    on every page (even pages containing embedded text)
                  </span>
                </label>

                <div>
                  <label
                    htmlFor="ocr-page-ranges"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Page Ranges{" "}
                    <span className="font-normal text-slate-400">
                      (optional, e.g. 1-3, 5)
                    </span>
                  </label>
                  <input
                    id="ocr-page-ranges"
                    type="text"
                    value={pageRanges}
                    onChange={(event) => setPageRanges(event.target.value)}
                    placeholder="All pages"
                    disabled={isProcessing}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </OcrOptionsPanel>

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
                    <span>Running OCR...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="h-4 w-4" aria-hidden="true" />
                    <span>Extract Text (OCR)</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5">
              <div>
                <h3 className="text-sm font-bold text-emerald-950">
                  OCR Complete — {result.original_filename}
                </h3>
                <p className="mt-0.5 text-xs text-emerald-900">
                  Engine: <strong>{result.engine_used}</strong> • Language:{" "}
                  <strong>{result.language}</strong> • OCR pages:{" "}
                  <strong>{result.ocr_pages_count}</strong> • Digital preserved:{" "}
                  <strong>{result.digital_pages_count}</strong> • Empty:{" "}
                  <strong>{result.empty_pages_count}</strong> •{" "}
                  {result.processing_time_ms} ms
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopy(result.full_text, "all")}
                >
                  {copiedKey === "all" ? (
                    <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{copiedKey === "all" ? "Copied All" : "Copy All Text"}</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    downloadExtractedText(
                      result.full_text,
                      `${result.original_filename.replace(/\.pdf$/i, "")}_ocr.txt`
                    )
                  }
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download .txt</span>
                </Button>
              </div>
            </div>

            <ul className="space-y-4">
              {result.pages.map((page) => {
                const badge =
                  SOURCE_BADGES[page.source] || SOURCE_BADGES.empty;
                return (
                  <li
                    key={page.page_number}
                    className="rounded-2xl border border-slate-200 bg-white p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Page {page.page_number}
                        </h4>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {page.average_confidence != null && (
                          <span className="text-xs text-slate-500">
                            Confidence:{" "}
                            {Math.round(page.average_confidence * 100)}%
                          </span>
                        )}
                      </div>

                      {page.text && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            handleCopy(page.text, `page-${page.page_number}`)
                          }
                        >
                          {copiedKey === `page-${page.page_number}` ? (
                            <Check
                              className="h-3.5 w-3.5 text-emerald-600"
                              aria-hidden="true"
                            />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {copiedKey === `page-${page.page_number}`
                              ? "Copied"
                              : "Copy Page"}
                          </span>
                        </Button>
                      )}
                    </div>

                    {page.text ? (
                      <pre className="mt-3 max-h-64 overflow-auto rounded-xl bg-slate-50 p-3.5 font-mono text-xs whitespace-pre-wrap text-slate-800">
                        {page.text}
                      </pre>
                    ) : (
                      <p className="mt-3 text-xs text-slate-500 italic">
                        No recognizable text detected on this page.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
