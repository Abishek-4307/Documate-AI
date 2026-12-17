import { useState } from "react";
import { AlertCircle, FileOutput, Loader2 } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PageSelectorGrid from "../components/PageSelectorGrid";
import { extractPdfPages } from "../services/api";

export default function ExtractPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [selectedPages, setSelectedPages] = useState([]);
  const [rangeInput, setRangeInput] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setSelectedPages([]);
    setRangeInput("");
    setError("");
    setResultDoc(null);
  }

  function handleTogglePage(pageNum) {
    setSelectedPages((prev) =>
      prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b)
    );
  }

  const allPages = selectedDoc
    ? Array.from({ length: selectedDoc.page_count }, (_, idx) => idx + 1)
    : [];

  const hasSelection =
    selectedPages.length > 0 || Boolean(rangeInput.trim());

  async function handleExtract() {
    if (!selectedDoc || !hasSelection || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const generated = await extractPdfPages({
        document_id: selectedDoc.id,
        pages: selectedPages.length > 0 ? selectedPages : null,
        ranges: rangeInput.trim() || null,
      });
      setResultDoc(generated);
    } catch (err) {
      setError(err.message || "Unable to extract pages.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Extract PDF Pages"
        description="Select specific pages or enter page ranges to pull them into a new standalone PDF in their original order."
        backTo="/tools"
        icon={<FileOutput className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
            <div>
              <label
                htmlFor="extract-ranges"
                className="block text-sm font-medium text-slate-800"
              >
                Page Ranges (optional, e.g., 1-2, 5)
              </label>
              <input
                id="extract-ranges"
                type="text"
                value={rangeInput}
                onChange={(event) => setRangeInput(event.target.value)}
                placeholder="e.g., 1, 3-5"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none sm:max-w-md"
              />
            </div>

            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  Or click pages to extract ({selectedPages.length} clicked)
                </p>
                {selectedPages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPages([])}
                    className="text-xs font-semibold text-slate-500 hover:text-blue-600"
                  >
                    Clear clicked pages
                  </button>
                )}
              </div>

              <PageSelectorGrid
                pages={allPages}
                mode="select"
                selectedPages={selectedPages}
                onTogglePage={handleTogglePage}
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

        <OrganizationResultCard
          title="Extracted PDF Ready"
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Extracted pages keep their original document order.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!selectedDoc || !hasSelection || isProcessing}
            onClick={handleExtract}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Extracting Pages...</span>
              </>
            ) : (
              <span>Extract Pages</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
