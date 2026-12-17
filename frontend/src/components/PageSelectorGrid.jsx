import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, GripVertical, RotateCw, Trash2 } from "lucide-react";

export default function PageSelectorGrid({
  pages = [],
  mode = "select",
  selectedPages = [],
  onTogglePage,
  onReorder,
  rotationAngle = 0,
  selectionVariant = "blue",
}) {
  const [dragIndex, setDragIndex] = useState(null);

  if (!pages.length) {
    return null;
  }

  function handleMove(fromIndex, toIndex) {
    if (toIndex < 0 || toIndex >= pages.length || !onReorder) return;
    const updated = [...pages];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);
    onReorder(updated);
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
      {pages.map((pageNum, index) => {
        const isSelected = selectedPages.includes(pageNum);
        const isDanger = selectionVariant === "danger" && isSelected;

        let cardBorder = "border-slate-200 bg-white hover:border-blue-300";
        if (isDanger) {
          cardBorder = "border-rose-500 bg-rose-50/70 ring-1 ring-rose-500";
        } else if (isSelected) {
          cardBorder = "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600";
        }

        if (mode === "reorder") {
          return (
            <div
              key={pageNum}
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
              className={`flex flex-col items-center justify-between rounded-xl border p-3 shadow-2xs transition-all ${
                dragIndex === index
                  ? "border-blue-600 bg-blue-50 opacity-70"
                  : "border-slate-200 bg-white hover:border-blue-300"
              }`}
            >
              <div className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-400">
                <span>#{index + 1}</span>
                <GripVertical className="h-3.5 w-3.5 cursor-grab" aria-hidden="true" />
              </div>

              <div className="my-3 flex h-16 w-12 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-sm font-bold text-slate-800">
                {pageNum}
              </div>

              <p className="text-xs font-medium text-slate-700">
                Page {pageNum}
              </p>

              <div className="mt-2 flex items-center gap-1">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => handleMove(index, index - 1)}
                  aria-label={`Move page ${pageNum} earlier`}
                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                >
                  <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={index === pages.length - 1}
                  onClick={() => handleMove(index, index + 1)}
                  aria-label={`Move page ${pageNum} later`}
                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                >
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        }

        return (
          <button
            key={pageNum}
            type="button"
            onClick={() => onTogglePage?.(pageNum)}
            aria-pressed={isSelected}
            className={`relative flex flex-col items-center rounded-xl border p-3 text-center transition-all ${cardBorder}`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500">
                P.{pageNum}
              </span>
              {isSelected && (
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-white ${
                    isDanger ? "bg-rose-600" : "bg-blue-600"
                  }`}
                >
                  {isDanger ? (
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Check className="h-3 w-3" aria-hidden="true" />
                  )}
                </span>
              )}
            </div>

            <div
              className="my-3 flex h-14 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-bold text-slate-800 transition-transform"
              style={
                isSelected && rotationAngle
                  ? { transform: `rotate(${rotationAngle}deg)` }
                  : undefined
              }
            >
              {pageNum}
            </div>

            <span className="text-xs font-medium text-slate-700">
              Page {pageNum}
            </span>
            {isSelected && rotationAngle > 0 && (
              <span className="mt-1 inline-flex items-center gap-0.5 text-[10px] font-semibold text-violet-700">
                <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
                {rotationAngle}&deg;
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
