import { useState } from "react";
import { AlertCircle, FileText, Loader2 } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OcrOptionsPanel from "../components/OcrOptionsPanel";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import { generateSearchablePdf } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

export default function SearchablePdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [language, setLanguage] = useState("eng");
  const [dpi, setDpi] = useState(200);
  const [forceOcr, setForceOcr] = useState(false);
  const [preprocess, setPreprocess] = useState(true);
  const [enhanceContrast, setEnhanceContrast] = useState(false);
  const [deskew, setDeskew] = useState(false);
  const [denoise, setDenoise] = useState(false);
  const [outputFilename, setOutputFilename] = useState("");

  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!selectedDoc || isGenerating) return;

    setIsGenerating(true);
    setError("");
    setResult(null);

    try {
      const response = await generateSearchablePdf({
        document_id: selectedDoc.id,
        language,
        force_ocr: forceOcr,
        dpi,
        preprocess,
        deskew,
        enhance_contrast: enhanceContrast,
        denoise,
        output_filename: outputFilename.trim() ? outputFilename.trim() : null,
      });
      setResult(response);
    } catch (err) {
      setError(
        err.message || "Unable to generate a searchable PDF for this document."
      );
    } finally {
      setIsGenerating(false);
    }
  }

  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.searchable_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="OCR & Document Scanning"
        title="Searchable PDF"
        description="Embed an invisible searchable text layer into scanned PDFs while keeping original page visuals and layout intact."
        backTo="/tools"
        icon={<FileText className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Selected PDF: {selectedDoc.original_filename}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedDoc.page_count}{" "}
                {selectedDoc.page_count === 1 ? "page" : "pages"} •{" "}
                {formatFileSize(selectedDoc.file_size)} • Creates a new
                searchable copy without modifying the original.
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
              disabled={isGenerating}
            >
              <label className="mt-3 flex cursor-pointer items-start gap-2 border-t border-slate-200 pt-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={forceOcr}
                  onChange={(event) => setForceOcr(event.target.checked)}
                  disabled={isGenerating}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>
                  Force OCR text-layer generation on every page (even pages that
                  already contain digital text)
                </span>
              </label>
            </OcrOptionsPanel>

            <div>
              <label
                htmlFor="searchable-output-filename"
                className="block text-sm font-medium text-slate-700"
              >
                Output Filename{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="searchable-output-filename"
                type="text"
                maxLength={255}
                value={outputFilename}
                onChange={(event) => setOutputFilename(event.target.value)}
                placeholder="e.g. scanned_report_searchable.pdf"
                disabled={isGenerating}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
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

            <div className="flex justify-end">
              <Button type="submit" disabled={isGenerating}>
                {isGenerating ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Generating Searchable PDF...</span>
                  </>
                ) : (
                  <>
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <span>Generate Searchable PDF</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && resultDoc && (
          <div className="mt-6 space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 text-xs sm:grid-cols-4">
              <div>
                <span className="text-slate-500">OCR Applied</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.pages_ocr_applied} page(s)
                </p>
              </div>
              <div>
                <span className="text-slate-500">Digital Preserved</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.pages_preserved_digital} page(s)
                </p>
              </div>
              <div>
                <span className="text-slate-500">Text Added</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.extracted_chars_added} chars
                </p>
              </div>
              <div>
                <span className="text-slate-500">Engine / Language</span>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.engine_used} ({result.language})
                </p>
              </div>
            </div>

            <OrganizationResultCard
              title="Searchable PDF Ready"
              documents={[resultDoc]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
