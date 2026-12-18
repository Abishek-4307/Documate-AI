import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Image,
  Info,
  Loader2,
  Presentation,
  RefreshCw,
  Table,
} from "lucide-react";
import Button from "../components/Button";
import ConversionOptions from "../components/ConversionOptions";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { convertDocument, downloadDocument } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const PDF_CONVERSION_TARGETS = [
  {
    id: "pdf_to_word",
    label: "Word (.docx)",
    shortLabel: "PDF to Word",
    description: "Reconstruct headings and paragraphs into an editable DOCX document.",
    note: "Complex multi-column layouts and floating graphics may simplify.",
    icon: FileText,
  },
  {
    id: "pdf_to_excel",
    label: "Excel (.xlsx)",
    shortLabel: "PDF to Excel",
    description: "Extract detected tables and structured rows into worksheets.",
    note: "Pages without bordered tables fall back to line-based text extraction.",
    icon: Table,
  },
  {
    id: "pdf_to_powerpoint",
    label: "PowerPoint (.pptx)",
    shortLabel: "PDF to PowerPoint",
    description: "Create one editable presentation slide per PDF page in order.",
    note: "Focuses on editable text extraction rather than pixel-perfect graphics.",
    icon: Presentation,
  },
  {
    id: "pdf_to_jpg",
    label: "JPG Images (.jpg / .zip)",
    shortLabel: "PDF to JPG",
    description: "Render every page as a compressed JPG (ZIP archive if multi-page).",
    note: "Configurable DPI resolution and JPEG quality.",
    icon: Image,
  },
  {
    id: "pdf_to_png",
    label: "PNG Images (.png / .zip)",
    shortLabel: "PDF to PNG",
    description: "Render every page as a lossless PNG (ZIP archive if multi-page).",
    note: "Configurable DPI resolution; multi-page PDFs export as a ZIP archive.",
    icon: Image,
  },
];

export default function ConvertPdfPage({ initialType = "pdf_to_word" }) {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [conversionType, setConversionType] = useState(initialType);
  const [dpi, setDpi] = useState(150);
  const [imageQuality, setImageQuality] = useState(85);
  const [outputFilename, setOutputFilename] = useState("");
  const [isConverting, setIsConverting] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const activeTarget =
    PDF_CONVERSION_TARGETS.find((item) => item.id === conversionType) ||
    PDF_CONVERSION_TARGETS[0];

  const isImageOutput =
    conversionType === "pdf_to_jpg" || conversionType === "pdf_to_png";

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  function handleSelectType(nextType) {
    setConversionType(nextType);
    setError("");
    setResult(null);
  }

  async function handleConvert() {
    if (!selectedDoc || isConverting) return;

    setIsConverting(true);
    setError("");
    setResult(null);
    try {
      const payload = {
        document_id: selectedDoc.id,
        conversion_type: conversionType,
        settings: {
          dpi,
          image_quality: imageQuality,
          output_filename: outputFilename.trim() || null,
        },
      };
      const response = await convertDocument(payload);
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to convert the selected PDF.");
    } finally {
      setIsConverting(false);
    }
  }

  async function handleDownload() {
    if (!result || isDownloading) return;
    setError("");
    setIsDownloading(true);
    try {
      await downloadDocument(result.document_id, result.converted_filename);
    } catch (err) {
      setError(err.message || "Unable to download converted file.");
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Conversion"
        title={activeTarget.shortLabel}
        description="Convert your uploaded PDF documents into Word, Excel, PowerPoint, JPG, or PNG while preserving your original PDF."
        backTo="/tools"
        icon={<RefreshCw className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Choose Output Format
            </h2>
            <Button to="/convert/to-pdf" variant="ghost" size="sm">
              Need Office or Images to PDF?
            </Button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PDF_CONVERSION_TARGETS.map((target) => {
              const Icon = target.icon;
              const isActive = conversionType === target.id;
              return (
                <button
                  key={target.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleSelectType(target.id)}
                  className={`flex flex-col justify-between rounded-xl border p-4 text-left transition-all ${
                    isActive
                      ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                      : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Icon
                        className={`h-4 w-4 ${
                          isActive ? "text-blue-600" : "text-slate-500"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-bold text-slate-900">
                        {target.label}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      {target.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
            <h3 className="mb-4 text-sm font-semibold text-slate-900">
              2. Configure {activeTarget.label} Options ({selectedDoc.original_filename} —{" "}
              {formatFileSize(selectedDoc.file_size)})
            </h3>
            <ConversionOptions
              conversionType={conversionType}
              dpi={dpi}
              onDpiChange={setDpi}
              imageQuality={imageQuality}
              onImageQualityChange={setImageQuality}
              outputFilename={outputFilename}
              onOutputFilenameChange={setOutputFilename}
              showImageOptions={isImageOutput}
            />
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
              <span>{activeTarget.note}</span>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div
            role="status"
            className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="h-5 w-5 text-emerald-600"
                  aria-hidden="true"
                />
                <h3 className="text-base font-bold text-slate-900">
                  Conversion Complete
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold uppercase text-emerald-800">
                {result.output_format}
              </span>
            </div>

            <p className="mt-2 text-sm text-slate-700">{result.message}</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Original Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.original_file_size)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Converted Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.converted_file_size)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Output File</p>
                <p
                  className="mt-1 truncate text-sm font-bold text-slate-900"
                  title={result.converted_filename}
                >
                  {result.converted_filename}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleDownload}
                disabled={isDownloading}
              >
                {isDownloading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {isDownloading
                    ? "Downloading..."
                    : `Download ${result.output_format.toUpperCase()}`}
                </span>
              </Button>
              <Button to="/documents" variant="outline" size="md">
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Go to My Documents</span>
              </Button>
            </div>
          </div>
        )}

        <div className="mt-8 flex justify-end">
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={handleConvert}
            disabled={!selectedDoc || isConverting}
          >
            {isConverting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Converting to {activeTarget.label}...</span>
              </>
            ) : (
              <span>Convert to {activeTarget.label}</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
