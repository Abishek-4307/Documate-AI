import { useState } from "react";
import { AlertCircle, Hash, Loader2 } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import { addPdfPageNumbers } from "../services/api";

const PLACEMENTS = [
  { id: "top_left", label: "Top Left" },
  { id: "top_center", label: "Top Center" },
  { id: "top_right", label: "Top Right" },
  { id: "bottom_left", label: "Bottom Left" },
  { id: "bottom_center", label: "Bottom Center" },
  { id: "bottom_right", label: "Bottom Right" },
];

const PREVIEW_POSITIONS = {
  top_left: "items-start justify-start",
  top_center: "items-start justify-center",
  top_right: "items-start justify-end",
  bottom_left: "items-end justify-start",
  bottom_center: "items-end justify-center",
  bottom_right: "items-end justify-end",
};

export default function PageNumbersPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [startNumber, setStartNumber] = useState(1);
  const [placement, setPlacement] = useState("bottom_center");
  const [fontSize, setFontSize] = useState(12);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResultDoc(null);
  }

  const parsedStart = Math.max(1, Number(startNumber) || 1);
  const parsedFontSize = Math.min(48, Math.max(8, Number(fontSize) || 12));

  async function handleAddNumbers() {
    if (!selectedDoc || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const generated = await addPdfPageNumbers({
        document_id: selectedDoc.id,
        start_number: parsedStart,
        placement,
        font_size: parsedFontSize,
      });
      setResultDoc(generated);
    } catch (err) {
      setError(err.message || "Unable to add page numbers.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Add Page Numbers"
        description="Stamp clean, configurable page numbers across your PDF with custom starting number, placement, and font size."
        backTo="/tools"
        icon={<Hash className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 grid grid-cols-1 gap-6 rounded-2xl border border-slate-200 bg-white p-6 md:grid-cols-12">
            <div className="space-y-5 md:col-span-7">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="start-number-input"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Starting Number
                  </label>
                  <input
                    id="start-number-input"
                    type="number"
                    min={1}
                    max={100000}
                    value={startNumber}
                    onChange={(event) => setStartNumber(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="font-size-input"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Font Size ({parsedFontSize} pt)
                  </label>
                  <input
                    id="font-size-input"
                    type="number"
                    min={8}
                    max={48}
                    value={fontSize}
                    onChange={(event) => setFontSize(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <p className="text-sm font-medium text-slate-800">Placement</p>
                <div className="mt-2 grid grid-cols-3 gap-2.5">
                  {PLACEMENTS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setPlacement(option.id)}
                      aria-pressed={placement === option.id}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all ${
                        placement === option.id
                          ? "border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-600"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-5 md:col-span-5">
              <p className="mb-3 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Placement Preview
              </p>
              <div
                className={`flex h-52 w-40 rounded-lg border border-slate-300 bg-white p-3 shadow-xs ${
                  PREVIEW_POSITIONS[placement]
                }`}
              >
                <span
                  className="font-semibold text-slate-800"
                  style={{ fontSize: `${Math.min(24, parsedFontSize)}px` }}
                >
                  {parsedStart}
                </span>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                Pages {parsedStart} &ndash;{" "}
                {parsedStart + selectedDoc.page_count - 1}
              </p>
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

        <OrganizationResultCard
          title="Page Numbers Added Successfully"
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Original document remains unchanged.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!selectedDoc || isProcessing}
            onClick={handleAddNumbers}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Adding Page Numbers...</span>
              </>
            ) : (
              <span>Add Page Numbers</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
