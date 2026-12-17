import { useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  FileText,
  GripVertical,
  Layers,
  Loader2,
  Trash2,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import { mergePdfs } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

export default function MergePdfPage() {
  const [selectedDocs, setSelectedDocs] = useState([]);
  const [dragIndex, setDragIndex] = useState(null);
  const [outputFilename, setOutputFilename] = useState("merged_document.pdf");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleAddDocument(doc) {
    setError("");
    setResultDoc(null);
    setSelectedDocs((prev) => {
      if (prev.some((item) => item.id === doc.id)) {
        return prev.filter((item) => item.id !== doc.id);
      }
      return [...prev, doc];
    });
  }

  function handleMove(fromIndex, toIndex) {
    if (toIndex < 0 || toIndex >= selectedDocs.length) return;
    setSelectedDocs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  function handleRemove(indexToRemove) {
    setResultDoc(null);
    setSelectedDocs((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  }

  async function handleMerge() {
    if (selectedDocs.length < 2 || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const merged = await mergePdfs({
        document_ids: selectedDocs.map((doc) => doc.id),
        output_filename: outputFilename.trim() || "merged_document.pdf",
      });
      setResultDoc(merged);
    } catch (err) {
      setError(err.message || "Unable to merge selected PDFs.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Merge PDF"
        description="Select two or more uploaded PDFs, drag to set the exact merge order, and generate a single combined document."
        backTo="/tools"
        icon={<Layers className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple
          selectedIds={selectedDocs.map((doc) => doc.id)}
          onAddDocument={handleAddDocument}
        />

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900">
              Final Merge Order ({selectedDocs.length} selected)
            </h3>
            {selectedDocs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDocs([]);
                  setResultDoc(null);
                }}
                className="text-xs font-semibold text-slate-500 hover:text-rose-600"
              >
                Clear selection
              </button>
            )}
          </div>

          {selectedDocs.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">
              Select at least 2 PDFs above to define your merge order.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {selectedDocs.map((doc, index) => (
                <li
                  key={doc.id}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null && dragIndex !== index) {
                      handleMove(dragIndex, index);
                    }
                    setDragIndex(null);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`flex items-center justify-between gap-3 px-5 py-3.5 transition-colors ${
                    dragIndex === index ? "bg-blue-50/70 opacity-75" : ""
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <GripVertical
                      className="h-4 w-4 shrink-0 cursor-grab text-slate-400"
                      aria-hidden="true"
                    />
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">
                      {index + 1}
                    </span>
                    <FileText
                      className="h-4 w-4 shrink-0 text-blue-600"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {doc.original_filename}
                      </p>
                      <p className="text-xs text-slate-500">
                        {doc.page_count}{" "}
                        {doc.page_count === 1 ? "page" : "pages"} •{" "}
                        {formatFileSize(doc.file_size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => handleMove(index, index - 1)}
                      aria-label={`Move ${doc.original_filename} up`}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={index === selectedDocs.length - 1}
                      onClick={() => handleMove(index, index + 1)}
                      aria-label={`Move ${doc.original_filename} down`}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(index)}
                      aria-label={`Remove ${doc.original_filename}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-6">
          <label
            htmlFor="merge-output-name"
            className="block text-sm font-medium text-slate-800"
          >
            Output Filename
          </label>
          <input
            id="merge-output-name"
            type="text"
            value={outputFilename}
            onChange={(event) => setOutputFilename(event.target.value)}
            placeholder="merged_document.pdf"
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none sm:max-w-sm"
          />
        </div>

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
          title="PDFs Merged Successfully"
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            {selectedDocs.length < 2
              ? "Select at least 2 PDFs to merge."
              : "Original PDFs remain unchanged."}
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={selectedDocs.length < 2 || isProcessing}
            onClick={handleMerge}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Merging PDFs...</span>
              </>
            ) : (
              <span>Merge {selectedDocs.length} PDFs</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
