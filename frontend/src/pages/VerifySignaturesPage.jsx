import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { getPdfSignatures, verifyPdfSignatures } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const OVERALL_STATUS_CONFIG = {
  valid_and_trusted: {
    label: "Valid Integrity & Trusted Certificate",
    bannerClass: "border-emerald-200 bg-emerald-50 text-emerald-950",
    icon: CheckCircle2,
    iconClass: "text-emerald-600",
  },
  cryptographically_valid_untrusted: {
    label: "Valid Signature Integrity (Untrusted Certificate)",
    bannerClass: "border-amber-200 bg-amber-50 text-amber-950",
    icon: AlertTriangle,
    iconClass: "text-amber-700",
  },
  modified_after_signing: {
    label: "Document Modified After Signing",
    bannerClass: "border-rose-200 bg-rose-50 text-rose-950",
    icon: ShieldAlert,
    iconClass: "text-rose-600",
  },
  invalid: {
    label: "Invalid / Tampered Cryptographic Signature",
    bannerClass: "border-rose-200 bg-rose-50 text-rose-950",
    icon: ShieldX,
    iconClass: "text-rose-600",
  },
  unsigned: {
    label: "Unsigned Document",
    bannerClass: "border-slate-200 bg-slate-50 text-slate-900",
    icon: Info,
    iconClass: "text-slate-500",
  },
};

function formatDateTime(value) {
  if (!value) return "Not reported";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString();
}

export default function VerifySignaturesPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [listingReport, setListingReport] = useState(null);
  const [verifyReport, setVerifyReport] = useState(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState("");

  async function inspectDocumentSignatures(docId) {
    setIsInspecting(true);
    setError("");
    setListingReport(null);
    setVerifyReport(null);
    try {
      const data = await getPdfSignatures(docId);
      setListingReport(data);
    } catch (err) {
      setError(
        err.message || "Unable to inspect digital signatures in this PDF."
      );
    } finally {
      setIsInspecting(false);
    }
  }

  async function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    await inspectDocumentSignatures(doc.id);
  }

  async function handleVerifyAll() {
    if (!selectedDoc || isVerifying) return;
    setIsVerifying(true);
    setError("");
    try {
      const report = await verifyPdfSignatures(selectedDoc.id);
      setVerifyReport(report);
    } catch (err) {
      setError(
        err.message || "Unable to run cryptographic signature verification."
      );
    } finally {
      setIsVerifying(false);
    }
  }

  const activeReport = verifyReport || listingReport;
  const signatures = activeReport?.signatures || [];
  const overallConfig = verifyReport
    ? OVERALL_STATUS_CONFIG[verifyReport.overall_status] ||
      OVERALL_STATUS_CONFIG.invalid
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="Verify PDF Signatures"
        description="Inspect embedded digital signatures, check cryptographic integrity, detect post-signing modifications, and view certificate trust status."
        backTo="/tools"
        icon={<ShieldCheck className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {isInspecting && (
          <div className="mt-6 flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
            <Loader2
              className="h-4 w-4 animate-spin text-blue-600"
              aria-hidden="true"
            />
            <span>Inspecting embedded PDF signatures...</span>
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

        {selectedDoc && activeReport && (
          <div className="mt-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {activeReport.original_filename}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {selectedDoc.page_count}{" "}
                  {selectedDoc.page_count === 1 ? "page" : "pages"} •{" "}
                  {formatFileSize(selectedDoc.file_size)} •{" "}
                  {activeReport.signature_count} signature(s) found
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isInspecting || isVerifying}
                  onClick={() => inspectDocumentSignatures(selectedDoc.id)}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      isInspecting ? "animate-spin" : ""
                    }`}
                    aria-hidden="true"
                  />
                  <span>Refresh List</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isInspecting || isVerifying}
                  onClick={handleVerifyAll}
                >
                  {isVerifying ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                      <span>Verify Signatures</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {verifyReport && overallConfig && (
              <div
                role="status"
                className={`flex items-start gap-3 rounded-2xl border p-5 ${overallConfig.bannerClass}`}
              >
                <overallConfig.icon
                  className={`mt-0.5 h-5 w-5 shrink-0 ${overallConfig.iconClass}`}
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-bold">{overallConfig.label}</p>
                  <p className="text-xs leading-relaxed">
                    {verifyReport.summary}
                  </p>
                  {verifyReport.has_signatures && (
                    <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5">
                        Integrity:{" "}
                        {verifyReport.all_cryptographically_valid
                          ? "Valid"
                          : "Invalid"}
                      </span>
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5">
                        Modification:{" "}
                        {verifyReport.any_document_modified
                          ? "Modified after signing"
                          : "Unmodified"}
                      </span>
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5">
                        Certificate Trust:{" "}
                        {verifyReport.all_trusted ? "Trusted" : "Untrusted"}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {signatures.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
                <Info
                  className="mx-auto h-8 w-8 text-slate-400"
                  aria-hidden="true"
                />
                <h3 className="mt-3 text-base font-semibold text-slate-900">
                  No Digital Signatures Found
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  {activeReport.message ||
                    "This PDF does not contain any embedded cryptographic signatures."}
                </p>
              </div>
            ) : (
              <ul className="space-y-4">
                {signatures.map((sig, index) => (
                  <li
                    key={`${sig.field_name}-${index}`}
                    className="rounded-2xl border border-slate-200 bg-white p-6"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">
                          {sig.field_name}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Signed by{" "}
                          <span className="font-semibold text-slate-900">
                            {sig.signer_subject}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            sig.cryptographically_valid
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          Integrity:{" "}
                          {sig.cryptographically_valid ? "Valid" : "Invalid"}
                        </span>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            sig.document_modified
                              ? "bg-rose-100 text-rose-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {sig.document_modified
                            ? "Modified After Signing"
                            : "Unmodified"}
                        </span>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            sig.trust_status === "trusted"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          Trust:{" "}
                          {sig.trust_status === "trusted"
                            ? "Trusted"
                            : "Untrusted"}
                        </span>
                      </div>
                    </div>

                    <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <dt className="text-slate-500">Certificate Issuer</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {sig.certificate_issuer}
                          {sig.is_self_signed ? " (Self-signed)" : ""}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Signing Time</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {formatDateTime(sig.signing_time)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Algorithm / Digest</dt>
                        <dd className="mt-0.5 font-mono text-slate-900">
                          {sig.signature_algorithm || "unknown"} /{" "}
                          {sig.digest_algorithm || "unknown"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Format (SubFilter)</dt>
                        <dd className="mt-0.5 font-mono text-slate-900">
                          {sig.subfilter || "Not specified"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Coverage / Diff</dt>
                        <dd className="mt-0.5 text-slate-900">
                          {sig.coverage_level} • {sig.modification_level}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Visible Appearance</dt>
                        <dd className="mt-0.5 text-slate-900">
                          {sig.has_visible_appearance
                            ? "Visible widget stamp"
                            : "Invisible cryptographic signature"}
                        </dd>
                      </div>
                      {sig.reason && (
                        <div>
                          <dt className="text-slate-500">Reason</dt>
                          <dd className="mt-0.5 text-slate-900">{sig.reason}</dd>
                        </div>
                      )}
                      {sig.location && (
                        <div>
                          <dt className="text-slate-500">Location</dt>
                          <dd className="mt-0.5 text-slate-900">
                            {sig.location}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {sig.trust_details && (
                      <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                        {sig.trust_details}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
