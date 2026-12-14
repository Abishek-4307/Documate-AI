import { useEffect, useState } from "react";
import { CheckCircle2, Info } from "lucide-react";
import Button from "../components/Button";
import FileList from "../components/FileList";
import PageHeader from "../components/PageHeader";
import ToolIcon from "../components/ToolIcon";
import UploadZone from "../components/UploadZone";
import { TOOL_WORKSPACES } from "../data/toolsCatalog";
import { validateSelectedFiles } from "../utils/fileValidation";

export default function PdfToolPage({ toolId }) {
  const config = TOOL_WORKSPACES[toolId];

  const [selectedFiles, setSelectedFiles] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [selectedMode, setSelectedMode] = useState(
    config?.modes?.[0]?.id || ""
  );
  const [actionNotice, setActionNotice] = useState(null);

  useEffect(() => {
    setSelectedFiles([]);
    setValidationErrors([]);
    setSelectedMode(config?.modes?.[0]?.id || "");
    setActionNotice(null);
  }, [toolId, config]);

  if (!config) {
    return null;
  }

  function handleFilesSelected(fileList) {
    setActionNotice(null);
    const baseList = config.multiple ? selectedFiles : [];
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      baseList,
      config
    );

    setValidationErrors(errors);

    if (acceptedFiles.length > 0) {
      if (config.multiple) {
        setSelectedFiles((prev) => [...prev, ...acceptedFiles]);
      } else {
        setSelectedFiles([acceptedFiles[0]]);
      }
    }
  }

  function handleRemoveFile(indexToRemove) {
    setActionNotice(null);
    setValidationErrors([]);
    setSelectedFiles((prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    );
  }

  function handleClearAll() {
    setActionNotice(null);
    setValidationErrors([]);
    setSelectedFiles([]);
  }

  function handleActionClick() {
    if (selectedFiles.length < config.minFiles) {
      setValidationErrors([
        `Please select at least ${config.minFiles} ${
          config.minFiles === 1 ? "file" : "files"
        } before continuing with ${config.name}.`,
      ]);
      setActionNotice(null);
      return;
    }

    setValidationErrors([]);
    const fileWord = selectedFiles.length === 1 ? "file" : "files";
    setActionNotice(
      `Validated ${selectedFiles.length} ${fileWord} for ${config.name}. Real PDF processing is intentionally disabled in Phase 2 and will be connected in upcoming phases.`
    );
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge={config.category}
        title={config.name}
        description={config.description}
        backTo="/tools"
        icon={<ToolIcon name={config.icon} className="h-6 w-6" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <UploadZone
          accept={config.accept}
          formatLabel={config.formatLabel}
          multiple={config.multiple}
          maxSizeMB={config.maxSizeMB}
          maxFiles={config.maxFiles}
          onFilesSelected={handleFilesSelected}
          validationErrors={validationErrors}
        />

        <div className="mt-6">
          <FileList
            files={selectedFiles}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
            emptyMessage={`No ${config.formatLabel} file selected yet. Drag and drop or browse to add ${
              config.multiple ? "files" : "a file"
            }.`}
          />
        </div>

        {config.modes && (
          <fieldset className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-5">
            <legend className="px-1 text-sm font-semibold text-slate-900">
              Options
            </legend>
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {config.modes.map((mode) => (
                <label
                  key={mode.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-sm font-medium transition-colors ${
                    selectedMode === mode.id
                      ? "border-blue-600 bg-blue-50/60 text-blue-900"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                  }`}
                >
                  <input
                    type="radio"
                    name={`mode-${config.id}`}
                    value={mode.id}
                    checked={selectedMode === mode.id}
                    onChange={() => setSelectedMode(mode.id)}
                    className="h-4 w-4 text-blue-600 focus:ring-blue-600"
                  />
                  <span>{mode.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {config.optionsTitle && (
          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-slate-800">
                {config.optionsTitle}
              </p>
              <p className="mt-0.5">{config.optionsDescription}</p>
            </div>
          </div>
        )}

        {actionNotice && (
          <div
            role="status"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
          >
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
              aria-hidden="true"
            />
            <span>{actionNotice}</span>
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6">
          <p className="text-xs text-slate-500">
            Frontend validation active • Files stay in your browser in Phase 2
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={handleActionClick}
            disabled={selectedFiles.length === 0}
          >
            {config.actionLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
