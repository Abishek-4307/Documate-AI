import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  FileKey2,
  Info,
  Loader2,
  PenTool,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import PdfEditorCanvas from "../components/PdfEditorCanvas";
import UploadZone from "../components/UploadZone";
import {
  getEditingDocumentMetadata,
  getEditingPagePreview,
  signPdf,
} from "../services/api";
import { formatFileSize, validateSelectedFiles } from "../utils/fileValidation";

const CERT_UPLOAD_CONFIG = {
  name: "PKCS#12 Certificate",
  accept: ".p12,.pfx,application/x-pkcs12",
  allowedExtensions: [".p12", ".pfx"],
  formatLabel: "PKCS#12 (.p12, .pfx)",
  multiple: false,
  maxFiles: 1,
  maxSizeMB: 5,
};

const FIELD_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const MAX_PASSPHRASE_BYTES = 512;

function getUtf8ByteLength(value) {
  return new TextEncoder().encode(value).length;
}

const DEFAULT_VISIBLE_BOX = {
  page_number: 1,
  x: 0.08,
  y: 0.78,
  width: 0.34,
  height: 0.14,
};

export default function SignPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [certFile, setCertFile] = useState(null);
  const [certErrors, setCertErrors] = useState([]);
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);

  const [fieldName, setFieldName] = useState("");
  const [reason, setReason] = useState("");
  const [location, setLocation] = useState("");
  const [contactInfo, setContactInfo] = useState("");
  const [outputFilename, setOutputFilename] = useState("");

  // Optional visible signature box
  const [visibleSignature, setVisibleSignature] = useState(false);
  const [visibleBox, setVisibleBox] = useState(DEFAULT_VISIBLE_BOX);
  const [previewMeta, setPreviewMeta] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const createdUrlsRef = useRef([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const revokePreviewUrls = useCallback(() => {
    createdUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    });
    createdUrlsRef.current = [];
    setPreviewUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      revokePreviewUrls();
    };
  }, [revokePreviewUrls]);

  const loadVisiblePlacementPreview = useCallback(
    async (docId, pageNum) => {
      setIsLoadingPreview(true);
      setPreviewError("");
      try {
        let meta = previewMeta;
        if (!meta || meta.document_id !== docId) {
          meta = await getEditingDocumentMetadata(docId);
          setPreviewMeta(meta);
        }
        const blob = await getEditingPagePreview(docId, {
          pageNumber: pageNum,
          dpi: 120,
        });
        revokePreviewUrls();
        const url = URL.createObjectURL(blob);
        createdUrlsRef.current.push(url);
        setPreviewUrl(url);
      } catch (err) {
        setPreviewError(
          err.message || "Unable to load page preview for signature placement."
        );
      } finally {
        setIsLoadingPreview(false);
      }
    },
    [previewMeta, revokePreviewUrls]
  );

  useEffect(() => {
    if (!selectedDoc || !visibleSignature) return;
    loadVisiblePlacementPreview(selectedDoc.id, visibleBox.page_number);
  }, [
    selectedDoc,
    visibleSignature,
    visibleBox.page_number,
    loadVisiblePlacementPreview,
  ]);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setPreviewMeta(null);
    revokePreviewUrls();
    setVisibleBox((prev) => ({ ...prev, page_number: 1 }));
  }

  function handleCertFilesSelected(fileList) {
    const { acceptedFiles, errors } = validateSelectedFiles(
      fileList,
      [],
      CERT_UPLOAD_CONFIG
    );
    setCertErrors(errors);
    setError("");
    setResult(null);
    if (acceptedFiles.length > 0) {
      setCertFile(acceptedFiles[0]);
    }
  }

  function handleVisibleCoordChange(key, rawValue) {
    const num = Number(rawValue);
    setVisibleBox((prev) => ({
      ...prev,
      [key]: rawValue === "" ? "" : Number.isFinite(num) ? num : rawValue,
    }));
  }

  function validateForm() {
    if (!selectedDoc) {
      return "Please select a PDF document first.";
    }
    if (!certFile) {
      return "Please upload a PKCS#12 (.p12 or .pfx) certificate bundle.";
    }
    if (!passphrase || !passphrase.trim()) {
      return "Certificate passphrase cannot be empty or whitespace only.";
    }
    if (getUtf8ByteLength(passphrase) > MAX_PASSPHRASE_BYTES) {
      return `Certificate passphrase cannot exceed ${MAX_PASSPHRASE_BYTES} UTF-8 bytes.`;
    }
    if (fieldName.trim() && !FIELD_NAME_RE.test(fieldName.trim())) {
      return "Signature field name may only contain letters, digits, '.', '_', or '-'.";
    }
    for (const [label, value, maxLen] of [
      ["Reason", reason, 500],
      ["Location", location, 255],
      ["Contact info", contactInfo, 255],
    ]) {
      if (value && CONTROL_CHARS_RE.test(value)) {
        return `${label} cannot contain control characters.`;
      }
      if (value.trim().length > maxLen) {
        return `${label} cannot exceed ${maxLen} characters.`;
      }
    }

    if (visibleSignature) {
      const page = Number(visibleBox.page_number);
      const x = Number(visibleBox.x);
      const y = Number(visibleBox.y);
      const width = Number(visibleBox.width);
      const height = Number(visibleBox.height);

      if (!Number.isInteger(page) || page < 1 || page > selectedDoc.page_count) {
        return `Visible signature page must be between 1 and ${selectedDoc.page_count}.`;
      }
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        return "Visible signature coordinates must be finite numbers.";
      }
      if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || width > 1 || height <= 0 || height > 1) {
        return "Visible signature coordinates must stay inside [0, 1].";
      }
      if (x + width > 1.000001 || y + height > 1.000001) {
        return "Visible signature box (x + width, y + height) cannot exceed 1.0.";
      }
    }

    return "";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    setError("");
    setResult(null);

    const formData = new FormData();
    formData.append("document_id", selectedDoc.id);
    formData.append("passphrase", passphrase);
    formData.append("certificate", certFile);

    if (fieldName.trim()) {
      formData.append("field_name", fieldName.trim());
    }
    if (reason.trim()) {
      formData.append("reason", reason.trim());
    }
    if (location.trim()) {
      formData.append("location", location.trim());
    }
    if (contactInfo.trim()) {
      formData.append("contact_info", contactInfo.trim());
    }
    if (outputFilename.trim()) {
      formData.append("output_filename", outputFilename.trim());
    }
    if (visibleSignature) {
      formData.append("visible_signature", "true");
      formData.append("visible_page", String(Number(visibleBox.page_number)));
      formData.append("visible_x", String(Number(visibleBox.x)));
      formData.append("visible_y", String(Number(visibleBox.y)));
      formData.append("visible_width", String(Number(visibleBox.width)));
      formData.append("visible_height", String(Number(visibleBox.height)));
    }

    try {
      const response = await signPdf(formData);
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to digitally sign the selected PDF.");
    } finally {
      setPassphrase("");
      setShowPassphrase(false);
      setIsSubmitting(false);
    }
  }

  const activePageMeta = useMemo(() => {
    if (!previewMeta?.pages) return null;
    return (
      previewMeta.pages.find((p) => p.page_number === Number(visibleBox.page_number)) ||
      previewMeta.pages[0] ||
      null
    );
  }, [previewMeta, visibleBox.page_number]);

  const visibleCanvasOps = useMemo(() => {
    if (!visibleSignature || !activePageMeta) return [];
    const x = Number(visibleBox.x);
    const y = Number(visibleBox.y);
    const width = Number(visibleBox.width);
    const height = Number(visibleBox.height);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return [];
    }
    return [
      {
        id: "visible-signature-box",
        type: "rect",
        page_number: activePageMeta.page_number,
        x,
        y,
        width,
        height,
        color: "#2563eb",
        fill_color: "#dbeafe",
        stroke_width: 2,
        opacity: 0.7,
      },
    ];
  }, [visibleSignature, activePageMeta, visibleBox]);

  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.signed_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="Sign PDF"
        description="Apply a genuine incremental PAdES cryptographic digital signature to a PDF using your PKCS#12 (.p12 or .pfx) certificate."
        backTo="/tools"
        icon={<PenTool className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Selected PDF: {selectedDoc.original_filename}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedDoc.page_count}{" "}
                  {selectedDoc.page_count === 1 ? "page" : "pages"} •{" "}
                  {formatFileSize(selectedDoc.file_size)}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Incremental PAdES Signature
              </span>
            </div>

            {/* Certificate Requirements & Privacy Notice */}
            <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs leading-relaxed text-blue-900">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">
                  PKCS#12 Certificate &amp; Privacy Requirements
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  <li>
                    Upload a valid <code>.p12</code> or <code>.pfx</code> bundle (max 5 MB) containing both a non-expired certificate with digital signature key usage and a supported private key (RSA ≥ 2048-bit, EC ≥ 256-bit, or Ed25519).
                  </li>
                  <li>
                    Certificates and passphrases are sent strictly via <code>multipart/form-data</code>, are never persisted or logged, and the passphrase clears automatically after every submission.
                  </li>
                  <li>
                    Cryptographic validity verifies document integrity; certificate trust depends on the recipient&apos;s or configured trust anchor store.
                  </li>
                </ul>
              </div>
            </div>

            {/* PKCS#12 Certificate Upload */}
            <div>
              <h3 className="text-sm font-medium text-slate-800">
                PKCS#12 Certificate Bundle (.p12 / .pfx){" "}
                <span className="text-rose-600">*</span>
              </h3>
              <div className="mt-2">
                {certFile ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                        <FileKey2 className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {certFile.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatFileSize(certFile.size)}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCertFile(null);
                        setCertErrors([]);
                      }}
                      disabled={isSubmitting}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  </div>
                ) : (
                  <UploadZone
                    accept={CERT_UPLOAD_CONFIG.accept}
                    formatLabel={CERT_UPLOAD_CONFIG.formatLabel}
                    multiple={false}
                    maxSizeMB={CERT_UPLOAD_CONFIG.maxSizeMB}
                    maxFiles={1}
                    onFilesSelected={handleCertFilesSelected}
                    validationErrors={certErrors}
                  />
                )}
              </div>
            </div>

            {/* Passphrase + Optional Field Metadata */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="sign-passphrase"
                  className="block text-sm font-medium text-slate-700"
                >
                  Certificate Passphrase <span className="text-rose-600">*</span>
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="sign-passphrase"
                    type={showPassphrase ? "text" : "password"}
                    value={passphrase}
                    onChange={(event) => setPassphrase(event.target.value)}
                    autoComplete="off"
                    placeholder="Enter PKCS#12 passphrase"
                    disabled={isSubmitting}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((prev) => !prev)}
                    aria-label={
                      showPassphrase
                        ? "Hide certificate passphrase"
                        : "Show certificate passphrase"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPassphrase ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sign-field-name"
                  className="block text-sm font-medium text-slate-700"
                >
                  Signature Field Name{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="sign-field-name"
                  type="text"
                  maxLength={64}
                  value={fieldName}
                  onChange={(event) => setFieldName(event.target.value)}
                  placeholder="e.g. Reviewer_Sig_1"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sign-reason"
                  className="block text-sm font-medium text-slate-700"
                >
                  Signing Reason{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="sign-reason"
                  type="text"
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="e.g. Final contract approval"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sign-location"
                  className="block text-sm font-medium text-slate-700"
                >
                  Signing Location{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="sign-location"
                  type="text"
                  maxLength={255}
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  placeholder="e.g. New York, NY"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sign-contact-info"
                  className="block text-sm font-medium text-slate-700"
                >
                  Contact Information{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="sign-contact-info"
                  type="text"
                  maxLength={255}
                  value={contactInfo}
                  onChange={(event) => setContactInfo(event.target.value)}
                  placeholder="e.g. legal@documate.ai"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sign-output-filename"
                  className="block text-sm font-medium text-slate-700"
                >
                  Output Filename{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="sign-output-filename"
                  type="text"
                  maxLength={255}
                  value={outputFilename}
                  onChange={(event) => setOutputFilename(event.target.value)}
                  placeholder="e.g. agreement_signed.pdf"
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {/* Optional Visible Signature Appearance */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={visibleSignature}
                  onChange={(event) => setVisibleSignature(event.target.checked)}
                  disabled={isSubmitting}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    Include visible signature stamp on page
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-600">
                    Optional visual appearance only. Cryptographic signature validity is embedded in the PDF regardless of whether a visible box is rendered.
                  </span>
                </span>
              </label>

              {visibleSignature && (
                <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <label
                        htmlFor="visible-sig-page"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Page (1–{selectedDoc.page_count})
                      </label>
                      <input
                        id="visible-sig-page"
                        type="number"
                        min={1}
                        max={selectedDoc.page_count}
                        value={visibleBox.page_number}
                        onChange={(event) =>
                          handleVisibleCoordChange(
                            "page_number",
                            event.target.value
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="visible-sig-x"
                        className="block text-xs font-medium text-slate-700"
                      >
                        X (0–1)
                      </label>
                      <input
                        id="visible-sig-x"
                        type="number"
                        step="0.01"
                        min={0}
                        max={1}
                        value={visibleBox.x}
                        onChange={(event) =>
                          handleVisibleCoordChange("x", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="visible-sig-y"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Y (0–1)
                      </label>
                      <input
                        id="visible-sig-y"
                        type="number"
                        step="0.01"
                        min={0}
                        max={1}
                        value={visibleBox.y}
                        onChange={(event) =>
                          handleVisibleCoordChange("y", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="visible-sig-width"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Width (0–1)
                      </label>
                      <input
                        id="visible-sig-width"
                        type="number"
                        step="0.01"
                        min={0.02}
                        max={1}
                        value={visibleBox.width}
                        onChange={(event) =>
                          handleVisibleCoordChange("width", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="visible-sig-height"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Height (0–1)
                      </label>
                      <input
                        id="visible-sig-height"
                        type="number"
                        step="0.01"
                        min={0.02}
                        max={1}
                        value={visibleBox.height}
                        onChange={(event) =>
                          handleVisibleCoordChange("height", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  </div>

                  {activePageMeta && (
                    <PdfEditorCanvas
                      pageMeta={activePageMeta}
                      previewUrl={previewUrl}
                      isLoadingPreview={isLoadingPreview}
                      previewError={previewError}
                      onRetryPreview={() =>
                        loadVisiblePlacementPreview(
                          selectedDoc.id,
                          visibleBox.page_number
                        )
                      }
                      zoom={0.75}
                      activeTool="rect"
                      toolStyle={{
                        color: "#2563eb",
                        fillColor: "#dbeafe",
                        useFill: true,
                        strokeWidth: 2,
                        opacity: 0.7,
                      }}
                      operations={visibleCanvasOps}
                      selectedId={null}
                      onSelectOperation={() => {}}
                      onAddOperation={(op) =>
                        setVisibleBox((prev) => ({
                          ...prev,
                          x: op.x,
                          y: op.y,
                          width: op.width,
                          height: op.height,
                        }))
                      }
                    />
                  )}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-slate-500">
                Original PDF stays unchanged; a new signed PDF is created.
              </p>

              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Signing PDF...</span>
                  </>
                ) : (
                  <>
                    <PenTool className="h-4 w-4" aria-hidden="true" />
                    <span>Sign PDF</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && resultDoc && (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {result.message}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Format: <span className="font-semibold">{result.signature_format}</span>{" "}
                    • Field: <span className="font-semibold">{result.field_name}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Signer: <span className="font-medium">{result.signer_subject}</span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      result.signature?.cryptographically_valid
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-rose-100 text-rose-800"
                    }`}
                  >
                    Cryptographic Integrity:{" "}
                    {result.signature?.cryptographically_valid
                      ? "Valid"
                      : "Invalid"}
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      result.signature?.trust_status === "trusted"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    Certificate Trust:{" "}
                    {result.signature?.trust_status === "trusted"
                      ? "Trusted"
                      : "Untrusted"}
                  </span>
                </div>
              </div>

              {result.signature?.trust_details && (
                <p className="mt-3 text-xs text-slate-600">
                  {result.signature.trust_details}
                </p>
              )}

              <div className="mt-3">
                <Button to="/tools/verify-signatures" variant="outline" size="sm">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Open Signature Verifier</span>
                </Button>
              </div>
            </div>

            <OrganizationResultCard
              title="Signed PDF Ready"
              documents={[resultDoc]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
