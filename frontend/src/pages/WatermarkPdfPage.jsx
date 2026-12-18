import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Loader2,
  Stamp,
  Type,
  X,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import UploadZone from "../components/UploadZone";
import { addPdfWatermark, downloadDocument } from "../services/api";
import {
  formatFileSize,
  validateSelectedFiles,
} from "../utils/fileValidation";

const WATERMARK_IMAGE_CONFIG = {
  name: "Watermark Image",
  accept: ".jpg,.jpeg,.png,image/jpeg,image/png",
  allowedExtensions: [".jpg", ".jpeg", ".png"],
  formatLabel: "JPG or PNG (.jpg, .jpeg, .png)",
  multiple: false,
  maxFiles: 1,
  maxSizeMB: 10,
};

const POSITIONS = [
  { id: "center", label: "Center" },
  { id: "diagonal", label: "Diagonal" },
  { id: "top", label: "Top" },
  { id: "bottom", label: "Bottom" },
];

const PAGE_MODES = [
  { id: "all", label: "All Pages" },
  { id: "specific", label: "Specific Pages" },
  { id: "range", label: "Page Ranges" },
];

const COLOR_PRESETS = [
  "#64748b",
  "#1e293b",
  "#2563eb",
  "#dc2626",
  "#059669",
  "#7c3aed",
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const RANGE_TOKEN_RE = /^(\d+)(?:\s*-\s*(\d+))?$/;

function validatePageRangesInput(rawValue, totalPages, pageMode) {
  if (pageMode === "all") {
    return "";
  }
  const trimmed = (rawValue || "").trim();
  if (!trimmed) {
    return pageMode === "specific"
      ? "Enter one or more page numbers (e.g. 1, 3)."
      : "Enter page ranges (e.g. 1-3, 5).";
  }

  const tokens = trimmed
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return "Enter valid page numbers or ranges.";
  }

  for (const token of tokens) {
    const match = token.match(RANGE_TOKEN_RE);
    if (!match) {
      return `Invalid syntax "${token}". Use formats like "1-3, 5".`;
    }
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < 1) {
      return "Page numbers must be at least 1.";
    }
    if (start > end) {
      return `Invalid range "${token}": start page cannot exceed end page.`;
    }
    if (totalPages && (start > totalPages || end > totalPages)) {
      return `Range "${token}" exceeds the ${totalPages}-page document.`;
    }
  }
  return "";
}

export default function WatermarkPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [watermarkType, setWatermarkType] = useState("text");

  // Text watermark state
  const [text, setText] = useState("CONFIDENTIAL");
  const [fontSize, setFontSize] = useState(48);
  const [color, setColor] = useState("#64748b");

  // Image watermark state
  const [imageFile, setImageFile] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [imageValidationErrors, setImageValidationErrors] = useState([]);
  const [scale, setScale] = useState(0.35);

  // Shared placement, opacity, rotation, page selection & naming
  const [opacity, setOpacity] = useState(0.3);
  const [rotation, setRotation] = useState(0);
  const [position, setPosition] = useState("center");
  const [pageMode, setPageMode] = useState("all");
  const [pageRanges, setPageRanges] = useState("");
  const [outputFilename, setOutputFilename] = useState("");

  // Request lifecycle
  const [isApplying, setIsApplying] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [imageFile]);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  function handlePositionChange(nextPos) {
    setPosition(nextPos);
    if (nextPos === "diagonal" && rotation === 0) {
      setRotation(45);
    } else if (nextPos !== "diagonal" && rotation === 45) {
      setRotation(0);
    }
    setResult(null);
  }

  function handleImageSelected(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      WATERMARK_IMAGE_CONFIG
    );
    setImageValidationErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setImageFile(acceptedFiles[0]);
    }
  }

  const pageRangeError = useMemo(
    () =>
      selectedDoc
        ? validatePageRangesInput(pageRanges, selectedDoc.page_count, pageMode)
        : "",
    [selectedDoc, pageRanges, pageMode]
  );

  const textError =
    watermarkType === "text" && !text.trim()
      ? "Watermark text is required."
      : "";

  const colorError =
    watermarkType === "text" && !HEX_COLOR_RE.test(color)
      ? "Enter a valid 6-digit hex color (e.g. #64748b)."
      : "";

  const imageError =
    watermarkType === "image" && !imageFile
      ? "Upload a JPG or PNG image for image watermarks."
      : "";

  const isFormValid = Boolean(
    selectedDoc && !pageRangeError && !textError && !colorError && !imageError
  );

  const effectiveAngle =
    position === "diagonal" && rotation === 0 ? 45 : rotation;

  async function handleSubmit() {
    if (!selectedDoc || isApplying) return;

    if (!isFormValid) {
      setError(
        textError ||
          colorError ||
          imageError ||
          pageRangeError ||
          "Please fix validation errors before applying."
      );
      return;
    }

    const formData = new FormData();
    formData.append("document_id", selectedDoc.id);
    formData.append("watermark_type", watermarkType);
    formData.append("opacity", String(opacity));
    formData.append("rotation", String(rotation));
    formData.append("position", position);
    formData.append("page_mode", pageMode);

    if (pageMode !== "all" && pageRanges.trim()) {
      formData.append("page_ranges", pageRanges.trim());
    }
    if (outputFilename.trim()) {
      formData.append("output_filename", outputFilename.trim());
    }

    if (watermarkType === "text") {
      formData.append("text", text.trim());
      formData.append("font_size", String(fontSize));
      formData.append("color", color);
    } else {
      formData.append("scale", String(scale));
      formData.append("image", imageFile);
    }

    setIsApplying(true);
    setError("");
    setResult(null);
    try {
      const response = await addPdfWatermark(formData);
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to apply watermark to the selected PDF.");
    } finally {
      setIsApplying(false);
    }
  }

  async function handleDownload() {
    if (!result || isDownloading) return;
    setError("");
    setIsDownloading(true);
    try {
      await downloadDocument(result.document_id, result.watermarked_filename);
    } catch (err) {
      setError(err.message || "Unable to download watermarked PDF.");
    } finally {
      setIsDownloading(false);
    }
  }

  const previewPositionClass =
    position === "top"
      ? "items-start justify-center pt-5"
      : position === "bottom"
        ? "items-end justify-center pb-5"
        : "items-center justify-center";

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Editing"
        title="Add Watermark"
        description="Stamp custom text or JPG/PNG image watermarks across all pages or selected page ranges without altering your original PDF."
        backTo="/tools"
        icon={<Stamp className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/60 px-5 py-3.5 text-xs text-slate-600">
            Selected PDF:{" "}
            <span className="font-semibold text-slate-900">
              {selectedDoc.original_filename}
            </span>{" "}
            • {selectedDoc.page_count}{" "}
            {selectedDoc.page_count === 1 ? "page" : "pages"} •{" "}
            {formatFileSize(selectedDoc.file_size)}
          </div>
        )}

        {selectedDoc && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Configuration Panel */}
            <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
              {/* Mode Toggle */}
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  1. Watermark Type
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    aria-pressed={watermarkType === "text"}
                    onClick={() => {
                      setWatermarkType("text");
                      setError("");
                      setResult(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-all ${
                      watermarkType === "text"
                        ? "border-blue-600 bg-blue-50/70 text-blue-700 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    <Type className="h-4 w-4" aria-hidden="true" />
                    <span>Text Watermark</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={watermarkType === "image"}
                    onClick={() => {
                      setWatermarkType("image");
                      setError("");
                      setResult(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-all ${
                      watermarkType === "image"
                        ? "border-blue-600 bg-blue-50/70 text-blue-700 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                    <span>Image Watermark</span>
                  </button>
                </div>
              </div>

              {/* Type-Specific Settings */}
              {watermarkType === "text" ? (
                <div className="space-y-4 border-t border-slate-100 pt-5">
                  <div>
                    <label
                      htmlFor="watermark-text-input"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Watermark Text
                    </label>
                    <input
                      id="watermark-text-input"
                      type="text"
                      maxLength={200}
                      value={text}
                      onChange={(e) => {
                        setText(e.target.value);
                        setResult(null);
                      }}
                      placeholder="e.g. CONFIDENTIAL or DRAFT"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    {textError && (
                      <p className="mt-1 text-xs font-medium text-rose-600">
                        {textError}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="watermark-font-size"
                          className="block text-sm font-medium text-slate-800"
                        >
                          Font Size
                        </label>
                        <span className="text-xs font-semibold text-blue-700">
                          {fontSize} pt
                        </span>
                      </div>
                      <input
                        id="watermark-font-size"
                        type="range"
                        min={8}
                        max={144}
                        step={2}
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                        className="mt-2.5 w-full accent-blue-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="watermark-text-color"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Text Color
                      </label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          id="watermark-color-picker"
                          type="color"
                          aria-label="Pick watermark color"
                          value={HEX_COLOR_RE.test(color) ? color : "#64748b"}
                          onChange={(e) => setColor(e.target.value)}
                          className="h-10 w-11 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"
                        />
                        <input
                          id="watermark-text-color"
                          type="text"
                          value={color}
                          onChange={(e) => setColor(e.target.value)}
                          maxLength={7}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {COLOR_PRESETS.map((swatch) => (
                          <button
                            key={swatch}
                            type="button"
                            aria-label={`Select color ${swatch}`}
                            onClick={() => setColor(swatch)}
                            className={`h-5 w-5 rounded-full border ${
                              color.toLowerCase() === swatch
                                ? "ring-2 ring-blue-600 ring-offset-1"
                                : "border-slate-300"
                            }`}
                            style={{ backgroundColor: swatch }}
                          />
                        ))}
                      </div>
                      {colorError && (
                        <p className="mt-1 text-xs font-medium text-rose-600">
                          {colorError}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 border-t border-slate-100 pt-5">
                  {!imageFile ? (
                    <UploadZone
                      accept={WATERMARK_IMAGE_CONFIG.accept}
                      formatLabel={WATERMARK_IMAGE_CONFIG.formatLabel}
                      multiple={false}
                      maxSizeMB={WATERMARK_IMAGE_CONFIG.maxSizeMB}
                      maxFiles={1}
                      onFilesSelected={handleImageSelected}
                      validationErrors={imageValidationErrors}
                    />
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        {imagePreviewUrl && (
                          <img
                            src={imagePreviewUrl}
                            alt="Selected watermark preview"
                            className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-1"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {imageFile.name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatFileSize(imageFile.size)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setImageFile(null);
                          setImageValidationErrors([]);
                        }}
                        aria-label="Remove watermark image"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="watermark-image-scale"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Image Scale (% of page width)
                      </label>
                      <span className="text-xs font-semibold text-blue-700">
                        {Math.round(scale * 100)}%
                      </span>
                    </div>
                    <input
                      id="watermark-image-scale"
                      type="range"
                      min={0.05}
                      max={1.0}
                      step={0.05}
                      value={scale}
                      onChange={(e) => setScale(Number(e.target.value))}
                      className="mt-2.5 w-full accent-blue-600"
                    />
                  </div>
                </div>
              )}

              {/* Shared Controls: Position, Opacity, Rotation */}
              <div className="space-y-4 border-t border-slate-100 pt-5">
                <div>
                  <span className="block text-sm font-medium text-slate-800">
                    Position
                  </span>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {POSITIONS.map((item) => {
                      const isActive = position === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => handlePositionChange(item.id)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                            isActive
                              ? "border-blue-600 bg-blue-50/70 text-blue-700 ring-1 ring-blue-600"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="watermark-opacity"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Opacity
                      </label>
                      <span className="text-xs font-semibold text-blue-700">
                        {Math.round(opacity * 100)}%
                      </span>
                    </div>
                    <input
                      id="watermark-opacity"
                      type="range"
                      min={0.05}
                      max={1.0}
                      step={0.05}
                      value={opacity}
                      onChange={(e) => setOpacity(Number(e.target.value))}
                      className="mt-2.5 w-full accent-blue-600"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="watermark-rotation"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Rotation Angle
                      </label>
                      <span className="text-xs font-semibold text-blue-700">
                        {rotation}°
                      </span>
                    </div>
                    <input
                      id="watermark-rotation"
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={rotation}
                      onChange={(e) => setRotation(Number(e.target.value))}
                      className="mt-2.5 w-full accent-blue-600"
                    />
                  </div>
                </div>
              </div>

              {/* Page Selection & Output Filename */}
              <div className="space-y-4 border-t border-slate-100 pt-5">
                <div>
                  <span className="block text-sm font-medium text-slate-800">
                    Target Pages
                  </span>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {PAGE_MODES.map((mode) => {
                      const isActive = pageMode === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => {
                            setPageMode(mode.id);
                            setResult(null);
                          }}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                            isActive
                              ? "border-blue-600 bg-blue-50/70 text-blue-700 ring-1 ring-blue-600"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {pageMode !== "all" && (
                  <div>
                    <label
                      htmlFor="watermark-page-ranges"
                      className="block text-sm font-medium text-slate-800"
                    >
                      {pageMode === "specific"
                        ? "Specific Page Numbers"
                        : "Page Ranges"}
                    </label>
                    <input
                      id="watermark-page-ranges"
                      type="text"
                      value={pageRanges}
                      onChange={(e) => setPageRanges(e.target.value)}
                      placeholder={
                        pageMode === "specific"
                          ? "e.g. 1, 3, 5"
                          : "e.g. 1-3, 5"
                      }
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    {pageRangeError ? (
                      <p className="mt-1 text-xs font-medium text-rose-600">
                        {pageRangeError}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">
                        Document has {selectedDoc.page_count}{" "}
                        {selectedDoc.page_count === 1 ? "page" : "pages"}.
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="watermark-output-name"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Output Filename (Optional)
                  </label>
                  <input
                    id="watermark-output-name"
                    type="text"
                    maxLength={200}
                    value={outputFilename}
                    onChange={(e) => setOutputFilename(e.target.value)}
                    placeholder="Leave blank to use _watermarked suffix"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
              </div>
            </div>

            {/* Settings Preview Panel */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/50 p-6 lg:col-span-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Settings Preview
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Approximates placement, opacity, rotation, and scale. Not an
                  exact rendered PDF page.
                </p>

                <div
                  data-testid="watermark-settings-preview"
                  className={`relative mt-4 flex aspect-[3/4] w-full overflow-hidden rounded-xl border border-slate-300 bg-white p-4 shadow-xs ${previewPositionClass}`}
                >
                  {/* Simulated document background lines */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-5 flex flex-col gap-3 opacity-35"
                  >
                    <div className="h-3 w-2/3 rounded bg-slate-200" />
                    <div className="h-2.5 w-full rounded bg-slate-100" />
                    <div className="h-2.5 w-11/12 rounded bg-slate-100" />
                    <div className="h-2.5 w-4/5 rounded bg-slate-100" />
                    <div className="mt-4 h-2.5 w-full rounded bg-slate-100" />
                    <div className="h-2.5 w-10/12 rounded bg-slate-100" />
                  </div>

                  {watermarkType === "text" ? (
                    <span
                      className="pointer-events-none select-none text-center font-bold whitespace-nowrap"
                      style={{
                        color: HEX_COLOR_RE.test(color) ? color : "#64748b",
                        opacity,
                        fontSize: `${Math.max(10, Math.round(fontSize * 0.45))}px`,
                        transform: `rotate(${-effectiveAngle}deg)`,
                      }}
                    >
                      {text.trim() || "WATERMARK"}
                    </span>
                  ) : imagePreviewUrl ? (
                    <img
                      src={imagePreviewUrl}
                      alt="Watermark placement preview"
                      className="pointer-events-none max-h-[75%] select-none object-contain"
                      style={{
                        width: `${Math.round(scale * 100)}%`,
                        opacity,
                        transform: `rotate(${-effectiveAngle}deg)`,
                      }}
                    />
                  ) : (
                    <span className="text-center text-xs font-medium text-slate-400">
                      Upload a JPG or PNG image to preview placement
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
                  aria-hidden="true"
                />
                <span>
                  Target:{" "}
                  <strong>
                    {pageMode === "all"
                      ? `All ${selectedDoc.page_count} page(s)`
                      : pageRanges.trim() || "Pending page selection"}
                  </strong>{" "}
                  • Angle: <strong>{effectiveAngle}°</strong> • Opacity:{" "}
                  <strong>{Math.round(opacity * 100)}%</strong>
                </span>
              </div>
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
                  Watermark Applied
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                {result.pages_watermarked}{" "}
                {result.pages_watermarked === 1 ? "page" : "pages"} watermarked
              </span>
            </div>

            <p className="mt-2 text-sm text-slate-700">{result.message}</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Output Filename</p>
                <p
                  className="mt-1 truncate text-sm font-bold text-slate-900"
                  title={result.watermarked_filename}
                >
                  {result.watermarked_filename}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Pages Watermarked</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {result.pages_watermarked} of {result.page_count}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Output File Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(result.file_size)}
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
                <span>{isDownloading ? "Downloading..." : "Download PDF"}</span>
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
            onClick={handleSubmit}
            disabled={!isFormValid || isApplying}
          >
            {isApplying ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Applying Watermark...</span>
              </>
            ) : (
              <span>Apply Watermark</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
