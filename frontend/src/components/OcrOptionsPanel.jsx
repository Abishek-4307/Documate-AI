import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { getOcrCapabilities } from "../services/api";

const DPI_OPTIONS = [150, 200, 250, 300];

export function downloadExtractedText(text, filename) {
  const blob = new Blob([text || ""], { type: "text/plain;charset=utf-8" });
  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.setAttribute("download", filename || "extracted_text.txt");
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}

export default function OcrOptionsPanel({
  language,
  onLanguageChange,
  dpi = 200,
  onDpiChange,
  showDpi = true,
  preprocess,
  onPreprocessChange,
  enhanceContrast,
  onEnhanceContrastChange,
  deskew,
  onDeskewChange,
  denoise,
  onDenoiseChange,
  disabled = false,
  children,
}) {
  const [capabilities, setCapabilities] = useState(null);
  const [capsError, setCapsError] = useState("");

  useEffect(() => {
    let active = true;
    getOcrCapabilities()
      .then((data) => {
        if (!active) return;
        setCapabilities(data);
        if (
          data?.available_languages?.length > 0 &&
          !data.available_languages.some((l) => l.code === language)
        ) {
          onLanguageChange(data.available_languages[0].code);
        }
      })
      .catch((err) => {
        if (!active) return;
        setCapsError(
          err.message || "Unable to verify server OCR languages."
        );
      });
    return () => {
      active = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const availableLanguages = capabilities?.available_languages || [
    { code: "eng", label: "English", installed: true, engines: ["rapidocr"] },
  ];
  const plannedLanguages = capabilities?.planned_languages || [];
  const missingLanguages = plannedLanguages.filter((item) => !item.installed);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="ocr-language-select"
            className="block text-sm font-medium text-slate-700"
          >
            OCR Language
          </label>
          <select
            id="ocr-language-select"
            value={language}
            onChange={(event) => onLanguageChange(event.target.value)}
            disabled={disabled}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
          >
            {availableLanguages.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label} ({lang.code})
              </option>
            ))}
            {missingLanguages.map((lang) => (
              <option key={lang.code} value={lang.code} disabled>
                {lang.label} ({lang.code}) — Not installed on server
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            {capabilities?.primary_engine
              ? `Active engine: ${capabilities.primary_engine.toUpperCase()}`
              : "Uses installed server OCR language packs."}
          </p>
        </div>

        {showDpi && (
          <div>
            <label
              htmlFor="ocr-dpi-select"
              className="block text-sm font-medium text-slate-700"
            >
              Rendering Resolution (DPI)
            </label>
            <select
              id="ocr-dpi-select"
              value={dpi}
              onChange={(event) => onDpiChange?.(Number(event.target.value))}
              disabled={disabled}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
            >
              {DPI_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} DPI {opt === 200 ? "(Recommended)" : ""}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Higher DPI improves small-font accuracy with longer processing time.
            </p>
          </div>
        )}
      </div>

      {capsError && (
        <p className="text-xs text-amber-800">{capsError}</p>
      )}

      {capabilities?.notes?.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs leading-relaxed text-blue-900">
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
            aria-hidden="true"
          />
          <ul className="space-y-1">
            {capabilities.notes.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <p className="text-xs font-semibold text-slate-800">
          Image Preprocessing Options
        </p>
        <div className="mt-2.5 grid grid-cols-1 gap-2.5 text-xs text-slate-700 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={preprocess}
              onChange={(event) => onPreprocessChange(event.target.checked)}
              disabled={disabled}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>Smart resolution &amp; orientation normalization</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={enhanceContrast}
              onChange={(event) =>
                onEnhanceContrastChange(event.target.checked)
              }
              disabled={disabled}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>Contrast enhancement (CLAHE)</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={deskew}
              onChange={(event) => onDeskewChange(event.target.checked)}
              disabled={disabled}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>Auto-deskew slight page tilt</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={denoise}
              onChange={(event) => onDenoiseChange(event.target.checked)}
              disabled={disabled}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>Noise reduction filter</span>
          </label>
        </div>
        {children}
      </div>
    </div>
  );
}
