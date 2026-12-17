import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderOpen,
  Info,
  Loader2,
  Minimize2,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { compressPdf, downloadDocument } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const COMPRESSION_LEVELS = [
  {
    id: "low",
    title: "Low Compression",
    badge: "Best Quality",
    description:
      "Light lossless stream compression and high-quality image preservation.",
  },
  {
    id: "recommended",
    title: "Recommended",
    badge: "Balanced",
    description:
      "Standard content stream compression and balanced raster image optimization.",
  },
  {
    id: "high",
    title: "High Compression",
    badge: "Smallest Size",
    description:
      "Maximum stream compression and stronger image optimization for smaller files.",
  },
];

export default function CompressPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [compressionLevel, setCompressionLevel] = useState("recommended");
  const [removeMetadata, setRemoveMetadata] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  async function handleCompress() {
    if (!selectedDoc || isCompressing) return;

    setIsCompressing(true);
    setError("");
    setResult(null);
    try {
      const response = await compressPdf({
        document_id: selectedDoc.id,
        compression_level: compressionLevel,
        remove_metadata: removeMetadata,
      });
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to compress the selected PDF.");
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleDownload() {
    if (!result || isDownloading) return;
    setError("");
    setIsDownloading(true);
    try {
      await downloadDocument(result.document_id, result.compressed_filename);
    } catch (err) {
      setError(err.message || "Unable to download compressed PDF.");
    } finally {
      setIsDownloading(false);
    }
  }

  const isAlreadyOptimized = result?.processing_status === "already_optimized";

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Compression"
        title="Compress PDF"
        description="Optimize PDF content streams, embedded images, and optional metadata while keeping your original document intact."
        backTo="/tools"
        icon={<Minimize2 className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Compression Level ({selectedDoc.original_filename} —{" "}
                {formatFileSize(selectedDoc.file_size)})
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {COMPRESSION_LEVELS.map((level) => {
                  const isActive = compressionLevel === level.id;
                  return (
                    <button
                      key={level.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setCompressionLevel(level.id)}
                      className={`flex flex-col justify-between rounded-xl border p-4 text-left transition-all ${
                        isActive
                          ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900">
                            {level.title}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              isActive
                                ? "bg-blue-600 text-white"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {level.badge}
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-slate-600">
                          {level.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={removeMetadata}
                  onChange={(event) => setRemoveMetadata(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <div>
                  <span className="block text-sm font-medium text-slate-800">
                    Clean PDF metadata
                  </span>
                  <span className="block text-xs text-slate-500">
                    Remove optional document properties (Author, Title,
                    Producer, and XMP metadata) to reduce extra overhead.
                  </span>
                </div>
              </label>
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
            className={`mt-6 rounded-2xl border p-6 ${
              isAlreadyOptimized
                ? "border-blue-200 bg-blue-50/70"
                : "border-emerald-200 bg-emerald-50/80"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {isAlreadyOptimized ? (
                  <Info
                    className="h-5 w-5 shrink-0 text-blue-600"
                    aria-hidden="true"
                  />
                ) : (
                  <CheckCircle2
                    className="h-5 w-5 shrink-0 text-emerald-600"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {result.compressed_filename}
                  </h3>
                  <p className="text-xs text-slate-700">{result.message}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button to="/documents" variant="outline" size="sm">
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  <span>My Documents</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={isDownloading}
                  onClick={handleDownload}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isDownloading
                      ? "Downloading..."
                      : "Download Compressed PDF"}
                  </span>
                </Button>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <dt className="text-xs text-slate-500">Original Size</dt>
                <dd className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.original_file_size)}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <dt className="text-xs text-slate-500">Compressed Size</dt>
                <dd className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.compressed_file_size)}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <dt className="text-xs text-slate-500">Space Saved</dt>
                <dd className="mt-1 text-base font-bold text-emerald-700">
                  {formatFileSize(result.bytes_saved)}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <dt className="text-xs text-slate-500">Reduction</dt>
                <dd className="mt-1 text-base font-bold text-blue-700">
                  {result.percentage_reduction}%
                </dd>
              </div>
            </dl>
          </div>
        )}

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Actual reduction depends on PDF structure and existing image
            compression.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!selectedDoc || isCompressing}
            onClick={handleCompress}
          >
            {isCompressing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Compressing PDF...</span>
              </>
            ) : (
              <span>Compress PDF</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
