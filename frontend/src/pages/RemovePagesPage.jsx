import { useMemo, useState } from "react";
import { AlertCircle, FileMinus, Loader2 } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PageSelectorGrid from "../components/PageSelectorGrid";
import { removePdfPages } from "../services/api";

export default function RemovePagesPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [pagesToRemove, setPagesToRemove] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setPagesToRemove([]);
    setError("");
    setResultDoc(null);
  }

  function handleTogglePage(pageNum) {
    setError("");
    setPagesToRemove((prev) =>
      prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b)
    );
  }

  const allPages = useMemo(
    () =>
      selectedDoc
        ? Array.from({ length: selectedDoc.page_count }, (_, idx) => idx + 1)
        : [],
    [selectedDoc]
  );

  const remainingPages = useMemo(
    () => allPages.filter((p) => !pagesToRemove.includes(p)),
    [allPages, pagesToRemove]
  );

  const removesAllPages =
    Boolean(selectedDoc) && remainingPages.length === 0;

  async function handleRemovePages() {
    if (
      !selectedDoc ||
      pagesToRemove.length === 0 ||
      removesAllPages ||
      isProcessing
    ) {
      return;
    }

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const generated = await removePdfPages({
        document_id: selectedDoc.id,
        pages: pagesToRemove,
      });
      setResultDoc(generated);
    } catch (err) {
      setError(err.message || "Unable to remove selected pages.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Remove PDF Pages"
        description="Click the pages you want to delete and review which pages will remain before saving a clean new PDF."
        backTo="/tools"
        icon={<FileMinus className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs">
                <p className="font-semibold text-rose-900">
                  Pages to Remove ({pagesToRemove.length})
                </p>
                <p className="mt-1 text-rose-700">
                  {pagesToRemove.length > 0
                    ? pagesToRemove.join(", ")
                    : "None selected"}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs">
                <p className="font-semibold text-emerald-900">
                  Pages Remaining ({remainingPages.length})
                </p>
                <p className="mt-1 text-emerald-700">
                  {remainingPages.length > 0
                    ? remainingPages.join(", ")
                    : "0 pages — at least 1 page must remain"}
                </p>
              </div>
            </div>

            {removesAllPages && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  You cannot remove all pages from the PDF. Keep at least one
                  page unselected.
                </span>
              </div>
            )}

            <PageSelectorGrid
              pages={allPages}
              mode="select"
              selectedPages={pagesToRemove}
              onTogglePage={handleTogglePage}
              selectionVariant="danger"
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
          title="PDF Updated — Selected Pages Removed"
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Original PDF remains untouched in My Documents.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={
              !selectedDoc ||
              pagesToRemove.length === 0 ||
              removesAllPages ||
              isProcessing
            }
            onClick={handleRemovePages}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Removing Pages...</span>
              </>
            ) : (
              <span>Remove Selected Pages</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
