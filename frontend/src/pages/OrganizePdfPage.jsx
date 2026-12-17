import { useState } from "react";
import { AlertCircle, LayoutGrid, Loader2, RotateCcw } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PageSelectorGrid from "../components/PageSelectorGrid";
import { organizePdf } from "../services/api";

export default function OrganizePdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [pageOrder, setPageOrder] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setPageOrder(Array.from({ length: doc.page_count }, (_, idx) => idx + 1));
    setError("");
    setResultDoc(null);
  }

  function handleResetOrder() {
    if (!selectedDoc) return;
    setPageOrder(
      Array.from({ length: selectedDoc.page_count }, (_, idx) => idx + 1)
    );
  }

  async function handleOrganize() {
    if (!selectedDoc || pageOrder.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const generated = await organizePdf({
        document_id: selectedDoc.id,
        page_order: pageOrder,
      });
      setResultDoc(generated);
    } catch (err) {
      setError(err.message || "Unable to reorder PDF pages.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Organize PDF Pages"
        description="Drag and drop page tiles—or use the arrow buttons—to arrange your PDF pages in any custom order."
        backTo="/tools"
        icon={<LayoutGrid className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Page Order ({selectedDoc.original_filename})
                </h3>
                <p className="text-xs text-slate-500">
                  New order: {pageOrder.join(", ")}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetOrder}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Order</span>
              </Button>
            </div>

            <PageSelectorGrid
              pages={pageOrder}
              mode="reorder"
              onReorder={setPageOrder}
            />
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
          title="Reordered PDF Saved"
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Every original page is preserved in your new ordering.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!selectedDoc || isProcessing}
            onClick={handleOrganize}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving Order...</span>
              </>
            ) : (
              <span>Save Reordered PDF</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
