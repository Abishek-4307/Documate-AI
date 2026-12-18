import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import {
  getPdfSecurityMetadata,
  updatePdfSecurityMetadata,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const MAX_METADATA_FIELD_LENGTH = 500;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

const EDITABLE_FIELDS = [
  { key: "title", label: "Title", placeholder: "e.g. Q4 Financial Report" },
  { key: "author", label: "Author", placeholder: "e.g. DocuMate Finance Team" },
  { key: "subject", label: "Subject", placeholder: "e.g. Quarterly Earnings Summary" },
  { key: "keywords", label: "Keywords", placeholder: "e.g. finance, annual, confidential" },
  { key: "creator", label: "Creator", placeholder: "e.g. Microsoft Word" },
  { key: "producer", label: "Producer", placeholder: "e.g. DocuMate AI" },
];

function emptyFormValues() {
  return {
    title: "",
    author: "",
    subject: "",
    keywords: "",
    creator: "",
    producer: "",
  };
}

function mapMetadataToForm(meta) {
  return {
    title: meta?.title || "",
    author: meta?.author || "",
    subject: meta?.subject || "",
    keywords: meta?.keywords || "",
    creator: meta?.creator || "",
    producer: meta?.producer || "",
  };
}

export default function PdfMetadataPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [inspectedDocId, setInspectedDocId] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [formValues, setFormValues] = useState(emptyFormValues);
  const [outputFilename, setOutputFilename] = useState("");
  const [confirmStripAll, setConfirmStripAll] = useState(false);

  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isStripping, setIsStripping] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [result, setResult] = useState(null);

  async function loadMetadataForDocument(documentId) {
    setIsLoadingMeta(true);
    setError("");
    try {
      const data = await getPdfSecurityMetadata(documentId);
      setMetadata(data);
      setInspectedDocId(data.document_id || documentId);
      setFormValues(mapMetadataToForm(data));
      return data;
    } catch (err) {
      setMetadata(null);
      setError(
        err.message || "Unable to inspect metadata for the selected PDF."
      );
      return null;
    } finally {
      setIsLoadingMeta(false);
    }
  }

  async function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setResult(null);
    setStatusMessage("");
    setConfirmStripAll(false);
    setOutputFilename("");
    await loadMetadataForDocument(doc.id);
  }

  function handleFieldChange(key, value) {
    setFormValues((prev) => ({
      ...prev,
      [key]: value,
    }));
  }

  function validateEditableFields() {
    for (const field of EDITABLE_FIELDS) {
      const value = formValues[field.key];
      if (CONTROL_CHARS_RE.test(value)) {
        return `${field.label} cannot contain control characters.`;
      }
      if (value.length > MAX_METADATA_FIELD_LENGTH) {
        return `${field.label} must be at most ${MAX_METADATA_FIELD_LENGTH} characters.`;
      }
    }
    return "";
  }

  async function handleUpdateMetadata(event) {
    event.preventDefault();
    if (!selectedDoc || isSaving || isStripping) return;

    const validationError = validateEditableFields();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSaving(true);
    setError("");
    setStatusMessage("");
    setResult(null);

    const targetDocId = inspectedDocId || selectedDoc.id;
    const payload = {
      title: formValues.title.trim(),
      author: formValues.author.trim(),
      subject: formValues.subject.trim(),
      keywords: formValues.keywords.trim(),
      creator: formValues.creator.trim(),
      producer: formValues.producer.trim(),
      strip_all: false,
      output_filename: outputFilename.trim() ? outputFilename.trim() : null,
    };

    try {
      const response = await updatePdfSecurityMetadata(targetDocId, payload);
      setResult(response);
      setStatusMessage(
        response.message || "PDF metadata updated in a new document."
      );

      // Refresh metadata directly from the backend for the newly saved PDF
      const refreshed = await getPdfSecurityMetadata(response.document_id);
      setMetadata(refreshed);
      setInspectedDocId(refreshed.document_id || response.document_id);
      setFormValues(mapMetadataToForm(refreshed));
    } catch (err) {
      setError(err.message || "Unable to update PDF metadata.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleStripMetadata() {
    if (!selectedDoc || !confirmStripAll || isSaving || isStripping) return;

    setIsStripping(true);
    setError("");
    setStatusMessage("");
    setResult(null);

    const targetDocId = inspectedDocId || selectedDoc.id;
    const payload = {
      strip_all: true,
      output_filename: outputFilename.trim() ? outputFilename.trim() : null,
    };

    try {
      const response = await updatePdfSecurityMetadata(targetDocId, payload);
      setResult(response);
      setConfirmStripAll(false);
      setStatusMessage(
        response.message || "All Info and XMP metadata stripped cleanly."
      );

      // Refresh metadata directly from the backend to verify empty Info/XMP state
      const refreshed = await getPdfSecurityMetadata(response.document_id);
      setMetadata(refreshed);
      setInspectedDocId(refreshed.document_id || response.document_id);
      setFormValues(mapMetadataToForm(refreshed));
    } catch (err) {
      setError(err.message || "Unable to strip PDF metadata.");
    } finally {
      setIsStripping(false);
    }
  }

  const isBusy = isLoadingMeta || isSaving || isStripping;
  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.updated_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="PDF Metadata"
        description="Inspect hidden Info and XMP metadata inside a PDF, update document properties, or permanently strip all metadata into a new file."
        backTo="/tools"
        icon={<ShieldCheck className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {isLoadingMeta && (
          <div className="mt-6 flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading PDF metadata...</span>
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

        {statusMessage && (
          <div
            role="status"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
          >
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
              aria-hidden="true"
            />
            <span>{statusMessage}</span>
          </div>
        )}

        {metadata && (
          <div className="mt-6 space-y-6">
            {/* Inspected Read-Only Properties Summary */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Inspected Document: {metadata.original_filename}
                  </h2>
                  {selectedDoc && (
                    <p className="text-xs text-slate-500">
                      Original selection: {selectedDoc.original_filename} (
                      {formatFileSize(selectedDoc.file_size)})
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      metadata.has_xmp_metadata
                        ? "bg-amber-100 text-amber-900"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    XMP Stream:{" "}
                    {metadata.has_xmp_metadata ? "Present" : "None"}
                  </span>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      loadMetadataForDocument(inspectedDocId || selectedDoc.id)
                    }
                    disabled={isBusy}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        isLoadingMeta ? "animate-spin" : ""
                      }`}
                      aria-hidden="true"
                    />
                    <span>Refresh</span>
                  </Button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 text-xs sm:grid-cols-2">
                <div className="rounded-xl bg-white p-3">
                  <span className="font-medium text-slate-500">
                    Creation Date
                  </span>
                  <p className="mt-1 truncate font-mono text-slate-900">
                    {metadata.creation_date || "Not set"}
                  </p>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <span className="font-medium text-slate-500">
                    Modification Date
                  </span>
                  <p className="mt-1 truncate font-mono text-slate-900">
                    {metadata.mod_date || "Not set"}
                  </p>
                </div>
              </div>
            </div>

            {/* Section 1: Edit Standard Metadata Fields */}
            <form
              onSubmit={handleUpdateMetadata}
              noValidate
              className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6"
            >
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Update Metadata Fields
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Updates standard Info dictionary fields and saves a new copy
                  of your PDF. Existing creation and modification dates are
                  preserved.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {EDITABLE_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label
                      htmlFor={`meta-${field.key}`}
                      className="block text-sm font-medium text-slate-700"
                    >
                      {field.label}
                    </label>
                    <input
                      id={`meta-${field.key}`}
                      type="text"
                      maxLength={MAX_METADATA_FIELD_LENGTH}
                      value={formValues[field.key]}
                      onChange={(event) =>
                        handleFieldChange(field.key, event.target.value)
                      }
                      placeholder={field.placeholder}
                      disabled={isBusy}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label
                  htmlFor="meta-output-filename"
                  className="block text-sm font-medium text-slate-700"
                >
                  Output Filename{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="meta-output-filename"
                  type="text"
                  maxLength={255}
                  value={outputFilename}
                  onChange={(event) => setOutputFilename(event.target.value)}
                  placeholder="e.g. report_metadata_updated.pdf"
                  disabled={isBusy}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-slate-500">
                  Creates a new PDF document; your original file is preserved.
                </p>

                <Button type="submit" disabled={isBusy}>
                  {isSaving ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Updating Metadata...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Update Metadata</span>
                    </>
                  )}
                </Button>
              </div>
            </form>

            {/* Section 2: Permanently Strip All Metadata */}
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div className="flex-1">
                  <h3 className="text-base font-semibold text-amber-950">
                    Permanently Strip All Metadata
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-amber-900">
                    Unlike updating individual fields above, stripping metadata
                    completely wipes all standard and custom Info dictionary
                    entries (Title, Author, Creator, Producer, timestamps) and
                    removes embedded XMP XML metadata streams from a newly
                    generated PDF.
                  </p>

                  <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs font-medium text-amber-950">
                    <input
                      type="checkbox"
                      checked={confirmStripAll}
                      onChange={(event) =>
                        setConfirmStripAll(event.target.checked)
                      }
                      disabled={isBusy}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-700 focus:ring-amber-600"
                    />
                    <span>
                      I confirm permanently stripping all Info dictionary and
                      XMP metadata into a new PDF copy.
                    </span>
                  </label>

                  <div className="mt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!confirmStripAll || isBusy}
                      onClick={handleStripMetadata}
                    >
                      {isStripping ? (
                        <>
                          <Loader2
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                          <span>Stripping Metadata...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span>Strip All Metadata</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {result && resultDoc && (
          <OrganizationResultCard
            title={
              result.stripped_all
                ? "Metadata-Stripped PDF Ready"
                : "Updated Metadata PDF Ready"
            }
            documents={[resultDoc]}
          />
        )}
      </div>
    </div>
  );
}
