import { useState } from "react";
import { AlertCircle, Loader2, Scissors } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import { splitPdf } from "../services/api";

export default function SplitPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [mode, setMode] = useState("ranges");
  const [ranges, setRanges] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDocs, setResultDocs] = useState([]);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResultDocs([]);
    setRanges(doc.page_count > 1 ? `1-${doc.page_count}` : "1");
  }

  const isRangeMissing = mode === "ranges" && !ranges.trim();

  async function handleSplit() {
    if (!selectedDoc || isRangeMissing || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDocs([]);
    try {
      const resp = await splitPdf({
        document_id: selectedDoc.id,
        mode,
        ranges: mode === "ranges" ? ranges.trim() : null,
      });
      setResultDocs(resp.documents || []);
    } catch (err) {
      setError(err.message || "Unable to split PDF.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Split PDF"
        description="Separate a PDF by custom page ranges or split every page into its own standalone PDF document."
        backTo="/tools"
        icon={<Scissors className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
            <h3 className="text-sm font-semibold text-slate-900">
              Split Settings ({selectedDoc.original_filename} —{" "}
              {selectedDoc.page_count}{" "}
              {selectedDoc.page_count === 1 ? "page" : "pages"})
            </h3>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm font-medium ${
                  mode === "ranges"
                    ? "border-blue-600 bg-blue-50/60 text-blue-900"
                    : "border-slate-200 text-slate-700 hover:border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="split-mode"
                  value="ranges"
                  checked={mode === "ranges"}
                  onChange={() => setMode("ranges")}
                  className="h-4 w-4 text-blue-600"
                />
                <span>Split by page ranges</span>
              </label>

              <label
                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm font-medium ${
                  mode === "every_page"
                    ? "border-blue-600 bg-blue-50/60 text-blue-900"
                    : "border-slate-200 text-slate-700 hover:border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="split-mode"
                  value="every_page"
                  checked={mode === "every_page"}
                  onChange={() => setMode("every_page")}
                  className="h-4 w-4 text-blue-600"
                />
                <span>
                  Split every page ({selectedDoc.page_count} separate PDFs)
                </span>
              </label>
            </div>

            {mode === "ranges" && (
              <div className="mt-5">
                <label
                  htmlFor="split-ranges-input"
                  className="block text-sm font-medium text-slate-800"
                >
                  Page Ranges (comma-separated, e.g., 1-2, 3, 4-5)
                </label>
                <input
                  id="split-ranges-input"
                  type="text"
                  value={ranges}
                  onChange={(event) => setRanges(event.target.value)}
                  placeholder="e.g., 1-2, 3-4"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  Each comma-separated range creates one output PDF. Valid
                  pages: 1 to {selectedDoc.page_count}.
                </p>
              </div>
            )}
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
          title={`Split Complete — ${resultDocs.length} ${
            resultDocs.length === 1 ? "PDF" : "PDFs"
          } Generated`}
          documents={resultDocs}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Original PDF remains untouched in My Documents.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!selectedDoc || isRangeMissing || isProcessing}
            onClick={handleSplit}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Splitting PDF...</span>
              </>
            ) : (
              <span>Split PDF</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
