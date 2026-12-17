import { useState } from "react";
import { AlertCircle, Loader2, RotateCw } from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PageSelectorGrid from "../components/PageSelectorGrid";
import { rotatePdf } from "../services/api";

const ROTATIONS = [90, 180, 270];

export default function RotatePdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [rotation, setRotation] = useState(90);
  const [applyToAll, setApplyToAll] = useState(true);
  const [selectedPages, setSelectedPages] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultDoc, setResultDoc] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setSelectedPages([]);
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

  const isInvalidSelection =
    !selectedDoc || (!applyToAll && selectedPages.length === 0);

  async function handleRotate() {
    if (isInvalidSelection || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultDoc(null);
    try {
      const generated = await rotatePdf({
        document_id: selectedDoc.id,
        rotation,
        apply_to_all: applyToAll,
        pages: applyToAll ? null : selectedPages,
      });
      setResultDoc(generated);
    } catch (err) {
      setError(err.message || "Unable to rotate PDF pages.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Organization"
        title="Rotate PDF"
        description="Rotate individual pages or every page in your PDF by 90°, 180°, or 270° clockwise."
        backTo="/tools"
        icon={<RotateCw className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <div className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Rotation Angle (Clockwise)
              </h3>
              <div className="mt-3 flex flex-wrap gap-3">
                {ROTATIONS.map((angle) => (
                  <button
                    key={angle}
                    type="button"
                    onClick={() => setRotation(angle)}
                    aria-pressed={rotation === angle}
                    className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all ${
                      rotation === angle
                        ? "border-violet-600 bg-violet-50 text-violet-800 ring-1 ring-violet-600"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    <RotateCw className="h-4 w-4" aria-hidden="true" />
                    <span>{angle}&deg;</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Target Pages
              </h3>
              <div className="mt-3 flex flex-wrap gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="radio"
                    name="rotate-scope"
                    checked={applyToAll}
                    onChange={() => setApplyToAll(true)}
                    className="h-4 w-4 text-blue-600"
                  />
                  <span>All pages ({selectedDoc.page_count})</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="radio"
                    name="rotate-scope"
                    checked={!applyToAll}
                    onChange={() => setApplyToAll(false)}
                    className="h-4 w-4 text-blue-600"
                  />
                  <span>Select specific pages</span>
                </label>
              </div>

              <div className="mt-4">
                <PageSelectorGrid
                  pages={allPages}
                  mode="select"
                  selectedPages={applyToAll ? allPages : selectedPages}
                  onTogglePage={(pageNum) => {
                    if (applyToAll) setApplyToAll(false);
                    handleTogglePage(pageNum);
                  }}
                  rotationAngle={rotation}
                />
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

        <OrganizationResultCard
          title={`Rotated PDF Saved (${rotation}°)`}
          documents={resultDoc ? [resultDoc] : []}
        />

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Selected rotation: {rotation}&deg; clockwise
            {selectedDoc
              ? applyToAll
                ? " on all pages"
                : ` on ${selectedPages.length} page(s)`
              : ""}
            .
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={isInvalidSelection || isProcessing}
            onClick={handleRotate}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Rotating PDF...</span>
              </>
            ) : (
              <span>Apply Rotation</span>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
