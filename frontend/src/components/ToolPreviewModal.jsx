import { useEffect } from "react";
import { X } from "lucide-react";
import Button from "./Button";
import ToolIcon from "./ToolIcon";

export default function ToolPreviewModal({ tool, onClose }) {
  useEffect(() => {
    if (!tool) return;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tool, onClose]);

  if (!tool) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tool-preview-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
              <ToolIcon name={tool.icon} className="h-6 w-6" />
            </span>
            <div>
              <span className="inline-block rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-semibold text-violet-700">
                Upcoming Tool Interface
              </span>
              <h3
                id="tool-preview-title"
                className="mt-1 text-xl font-bold text-slate-900"
              >
                {tool.name}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600">
          {tool.description}
        </p>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
          This tool is part of the DocuMate AI catalog and will receive its
          dedicated processing workflow in an upcoming development phase. In
          Phase 2, upload workspaces are active for Merge, Split, Compress, PDF
          to Word, Word to PDF, PDF to JPG, and Organize PDF.
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            to="/tools/merge-pdf"
            onClick={onClose}
          >
            Try Merge PDF Workspace
          </Button>
        </div>
      </div>
    </div>
  );
}
