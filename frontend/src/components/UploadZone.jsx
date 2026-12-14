import { useRef, useState } from "react";
import { AlertCircle, FolderOpen, UploadCloud } from "lucide-react";
import Button from "./Button";

export default function UploadZone({
  accept,
  formatLabel,
  multiple = false,
  maxSizeMB = 25,
  maxFiles = 1,
  onFilesSelected,
  validationErrors = [],
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  function openFilePicker() {
    inputRef.current?.click();
  }

  function handleInputChange(event) {
    if (event.target.files?.length) {
      onFilesSelected(event.target.files);
      event.target.value = "";
    }
  }

  function handleDragOver(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragging) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (event.dataTransfer?.files?.length) {
      onFilesSelected(event.dataTransfer.files);
    }
  }

  function handleKeyDown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFilePicker();
    }
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label={`Upload ${formatLabel} files by clicking or dragging and dropping`}
        onClick={openFilePicker}
        onKeyDown={handleKeyDown}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
          isDragging
            ? "border-blue-600 bg-blue-50/70"
            : "border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/30"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={handleInputChange}
          className="sr-only"
          tabIndex={-1}
        />

        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
          <UploadCloud className="h-8 w-8" aria-hidden="true" />
        </div>

        <h2 className="mt-4 text-lg font-semibold text-slate-900">
          {isDragging
            ? "Drop your files here"
            : `Drag & drop your ${multiple ? "files" : "file"} here`}
        </h2>

        <p className="mt-1.5 text-sm text-slate-600">
          or browse from your computer
        </p>

        <div className="mt-5">
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={(event) => {
              event.stopPropagation();
              openFilePicker();
            }}
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            <span>Browse {multiple ? "Files" : "File"}</span>
          </Button>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-500">
          <span className="rounded-full border border-slate-200 bg-white px-3 py-1 font-medium">
            Accepted: {formatLabel}
          </span>
          <span className="rounded-full border border-slate-200 bg-white px-3 py-1 font-medium">
            Max size: {maxSizeMB} MB per file
          </span>
          {multiple && (
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 font-medium">
              Up to {maxFiles} files
            </span>
          )}
        </div>
      </div>

      {validationErrors.length > 0 && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-left text-sm text-rose-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <ul className="space-y-1">
              {validationErrors.map((err, index) => (
                <li key={`${err}-${index}`}>{err}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
