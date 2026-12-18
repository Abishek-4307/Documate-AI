import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  FolderOpen,
  Images,
  Loader2,
  MonitorPlay,
} from "lucide-react";
import Button from "../components/Button";
import ConversionOptions from "../components/ConversionOptions";
import FileList from "../components/FileList";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import {
  convertUploadedToPdf,
  downloadDocument,
  getConversionCapabilities,
} from "../services/api";
import {
  formatFileSize,
  validateSelectedFiles,
} from "../utils/fileValidation";

const TO_PDF_SOURCES = [
  {
    id: "word_to_pdf",
    name: "Word to PDF",
    label: "Word (.docx)",
    description: "Convert a Microsoft Word .docx file into a PDF document.",
    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    allowedExtensions: [".docx"],
    formatLabel: "DOCX (.docx)",
    multiple: false,
    maxFiles: 1,
    maxSizeMB: 25,
    requiresLibreOffice: true,
    icon: FileUp,
  },
  {
    id: "excel_to_pdf",
    name: "Excel to PDF",
    label: "Excel (.xlsx)",
    description: "Convert an Excel .xlsx workbook into a PDF document.",
    accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    allowedExtensions: [".xlsx"],
    formatLabel: "XLSX (.xlsx)",
    multiple: false,
    maxFiles: 1,
    maxSizeMB: 25,
    requiresLibreOffice: true,
    icon: FileSpreadsheet,
  },
  {
    id: "powerpoint_to_pdf",
    name: "PowerPoint to PDF",
    label: "PowerPoint (.pptx)",
    description: "Convert a PowerPoint .pptx presentation into a PDF document.",
    accept: ".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation",
    allowedExtensions: [".pptx"],
    formatLabel: "PPTX (.pptx)",
    multiple: false,
    maxFiles: 1,
    maxSizeMB: 25,
    requiresLibreOffice: true,
    icon: MonitorPlay,
  },
  {
    id: "jpg_to_pdf",
    name: "JPG to PDF",
    label: "JPG Images (.jpg / .jpeg)",
    description: "Combine one or more JPG images into a multi-page PDF preserving aspect ratio.",
    accept: ".jpg,.jpeg,image/jpeg",
    allowedExtensions: [".jpg", ".jpeg"],
    formatLabel: "JPG / JPEG (.jpg, .jpeg)",
    multiple: true,
    maxFiles: 50,
    maxSizeMB: 25,
    requiresLibreOffice: false,
    icon: Images,
  },
  {
    id: "png_to_pdf",
    name: "PNG to PDF",
    label: "PNG Images (.png)",
    description: "Combine one or more PNG images into a PDF preserving aspect ratio.",
    accept: ".png,image/png",
    allowedExtensions: [".png"],
    formatLabel: "PNG (.png)",
    multiple: true,
    maxFiles: 50,
    maxSizeMB: 25,
    requiresLibreOffice: false,
    icon: Images,
  },
];

export default function ConvertToPdfPage({ initialType = "jpg_to_pdf" }) {
  const [conversionType, setConversionType] = useState(initialType);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [outputFilename, setOutputFilename] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isConverting, setIsConverting] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [capabilities, setCapabilities] = useState(null);

  const activeConfig =
    TO_PDF_SOURCES.find((item) => item.id === conversionType) ||
    TO_PDF_SOURCES[3];

  useEffect(() => {
    let active = true;
    getConversionCapabilities()
      .then((data) => {
        if (active) {
          setCapabilities(data);
        }
      })
      .catch(() => {
        // Ignore capability probe error; backend conversion still enforces binary availability
      });
    return () => {
      active = false;
    };
  }, []);

  function handleSelectType(nextType) {
    setConversionType(nextType);
    setSelectedFiles([]);
    setValidationErrors([]);
    setError("");
    setResult(null);
  }

  function handleFilesSelected(incomingFiles) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      incomingFiles,
      activeConfig.multiple ? selectedFiles : [],
      activeConfig
    );
    setValidationErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setSelectedFiles((prev) =>
        activeConfig.multiple ? [...prev, ...acceptedFiles] : acceptedFiles
      );
    }
  }

  function handleRemoveFile(indexToRemove) {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setValidationErrors([]);
  }

  function handleClearAll() {
    setSelectedFiles([]);
    setValidationErrors([]);
  }

  async function handleConvert() {
    if (selectedFiles.length === 0 || isConverting) return;

    setIsConverting(true);
    setUploadProgress(0);
    setError("");
    setResult(null);
    try {
      const response = await convertUploadedToPdf(
        {
          conversionType,
          files: selectedFiles,
          outputFilename,
        },
        setUploadProgress
      );
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to convert selected file(s) to PDF.");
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
      setError(err.message || "Unable to download converted PDF.");
    } finally {
      setIsDownloading(false);
    }
  }

  const officeUnavailable =
    activeConfig.requiresLibreOffice &&
    capabilities &&
    !capabilities.libreoffice_available;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="Convert to PDF"
        title={activeConfig.name}
        description="Upload Word (.docx), Excel (.xlsx), PowerPoint (.pptx), JPG, or PNG files and convert them into a saved PDF document."
        backTo="/tools"
        icon={<FileUp className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Choose Source Format
            </h2>
            <Button to="/convert/from-pdf" variant="ghost" size="sm">
              Need PDF to Word, Excel, or Images?
            </Button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TO_PDF_SOURCES.map((source) => {
              const Icon = source.icon;
              const isActive = conversionType === source.id;
              return (
                <button
                  key={source.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleSelectType(source.id)}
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
                        {source.label}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      {source.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {officeUnavailable && (
          <div
            role="status"
            className="mb-6 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">
                LibreOffice is not detected on this backend server.
              </p>
              <p className="mt-0.5 text-xs text-amber-800">
                Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) to PDF
                conversions require headless LibreOffice (soffice) installed on
                the server. JPG and PNG conversions work without LibreOffice.
              </p>
            </div>
          </div>
        )}

        <UploadZone
          accept={activeConfig.accept}
          formatLabel={activeConfig.formatLabel}
          multiple={activeConfig.multiple}
          maxSizeMB={activeConfig.maxSizeMB}
          maxFiles={activeConfig.maxFiles}
          onFilesSelected={handleFilesSelected}
          validationErrors={validationErrors}
        />

        <div className="mt-6">
          <FileList
            files={selectedFiles}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
            emptyMessage={`No ${activeConfig.formatLabel} files selected yet.`}
          />
        </div>

        {selectedFiles.length > 0 && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
            <ConversionOptions
              conversionType={conversionType}
              outputFilename={outputFilename}
              onOutputFilenameChange={setOutputFilename}
              showImageOptions={false}
            />
          </div>
        )}

        {isConverting && uploadProgress > 0 && uploadProgress < 100 && (
          <div className="mt-4">
            <div className="flex justify-between text-xs font-medium text-blue-700">
              <span>Uploading source file(s)...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${uploadProgress}%` }}
              />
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
                  PDF Created Successfully
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                {result.page_count}{" "}
                {result.page_count === 1 ? "page" : "pages"}
              </span>
            </div>

            <p className="mt-2 text-sm text-slate-700">{result.message}</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Input Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.original_file_size)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Generated PDF Size</p>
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
                  {isDownloading ? "Downloading..." : "Download PDF"}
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
            disabled={selectedFiles.length === 0 || isConverting}
          >
            {isConverting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Converting to PDF...</span>
              </>
            ) : (
              <span>Convert to PDF</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
