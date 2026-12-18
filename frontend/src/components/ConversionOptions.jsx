import { FileOutput } from "lucide-react";

const DPI_OPTIONS = [
  { value: 72, label: "72 DPI (Compact)" },
  { value: 150, label: "150 DPI (Balanced)" },
  { value: 300, label: "300 DPI (High Detail)" },
];

export default function ConversionOptions({
  conversionType,
  dpi,
  onDpiChange,
  imageQuality,
  onImageQualityChange,
  outputFilename,
  onOutputFilenameChange,
  showImageOptions = false,
}) {
  return (
    <div className="space-y-5">
      {showImageOptions && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="conversion-dpi"
              className="block text-sm font-medium text-slate-800"
            >
              Image Resolution (DPI)
            </label>
            <select
              id="conversion-dpi"
              value={dpi}
              onChange={(event) => onDpiChange(Number(event.target.value))}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            >
              {DPI_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Multi-page PDFs are automatically packaged as a ZIP archive.
            </p>
          </div>

          {conversionType === "pdf_to_jpg" && (
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="conversion-quality"
                  className="block text-sm font-medium text-slate-800"
                >
                  JPEG Quality
                </label>
                <span className="text-xs font-semibold text-blue-700">
                  {imageQuality}%
                </span>
              </div>
              <input
                id="conversion-quality"
                type="range"
                min={10}
                max={95}
                step={5}
                value={imageQuality}
                onChange={(event) =>
                  onImageQualityChange(Number(event.target.value))
                }
                className="mt-3 w-full accent-blue-600"
              />
              <p className="mt-1 text-xs text-slate-500">
                Higher percentages preserve finer detail at larger file sizes.
              </p>
            </div>
          )}
        </div>
      )}

      <div>
        <label
          htmlFor="conversion-output-name"
          className="flex items-center gap-1.5 text-sm font-medium text-slate-800"
        >
          <FileOutput className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span>Output Filename (Optional)</span>
        </label>
        <input
          id="conversion-output-name"
          type="text"
          value={outputFilename}
          onChange={(event) => onOutputFilenameChange(event.target.value)}
          placeholder="Leave blank to keep source filename stem"
          maxLength={200}
          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
        />
      </div>
    </div>
  );
}
