import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileText,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  ScanSearch,
  Wallet,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import { extractPdfInformation, getAiChatStatus } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const DOC_DETAIL_LABELS = [
  ["title", "Document Title"],
  ["document_type", "Document Type"],
  ["document_number", "Document Number"],
  ["reference_number", "Reference Number"],
  ["document_date", "Document Date"],
  ["language", "Language"],
  ["issuing_organization", "Issuing Organization"],
];

const FINANCIAL_LABELS = [
  ["total_amount", "Total Amount"],
  ["subtotal", "Subtotal"],
  ["tax_amount", "Tax Amount"],
  ["discounts", "Discounts"],
  ["currency", "Currency"],
  ["payment_due", "Payment Due"],
  ["invoice_number", "Invoice Number"],
  ["transaction_reference", "Transaction Reference"],
];

function hasDocDetails(dd) {
  return Boolean(dd && DOC_DETAIL_LABELS.some(([k]) => Boolean(dd[k])));
}

function hasFinancialInfo(fin) {
  if (!fin) return false;
  return (
    FINANCIAL_LABELS.some(([k]) => Boolean(fin[k])) ||
    (fin.additional_items && fin.additional_items.length > 0)
  );
}

function hasContactInfo(ci) {
  if (!ci) return false;
  return (
    (ci.emails && ci.emails.length > 0) ||
    (ci.phone_numbers && ci.phone_numbers.length > 0) ||
    (ci.postal_addresses && ci.postal_addresses.length > 0) ||
    (ci.websites && ci.websites.length > 0)
  );
}

function buildReadableExtractionText(result) {
  if (!result) return "";
  const info = result.extracted_information || {};
  const lines = [
    `${result.document_filename} — KEY INFORMATION EXTRACTION`,
    result.document_type ? `Document Type: ${result.document_type}` : "",
  ].filter(Boolean);

  if (hasDocDetails(info.document_details)) {
    lines.push("", "Document Details:");
    DOC_DETAIL_LABELS.forEach(([key, label]) => {
      if (info.document_details[key]) {
        lines.push(`- ${label}: ${info.document_details[key]}`);
      }
    });
  }

  if (info.people_and_organizations?.length) {
    lines.push("", "People & Organizations:");
    info.people_and_organizations.forEach((item) => {
      const rolePart = item.role ? ` (${item.role})` : "";
      const pagesPart = item.page_numbers?.length ? ` [Pages: ${item.page_numbers.join(", ")}]` : "";
      lines.push(`- ${item.name}${rolePart} [${item.category}, ${item.certainty}]${pagesPart}`);
    });
  }

  if (info.important_dates?.length) {
    lines.push("", "Important Dates:");
    info.important_dates.forEach((item) => {
      const pagesPart = item.page_numbers?.length ? ` [Pages: ${item.page_numbers.join(", ")}]` : "";
      lines.push(`- ${item.label}: ${item.value} [${item.certainty}]${pagesPart}`);
    });
  }

  if (hasFinancialInfo(info.financial_information)) {
    lines.push("", "Financial Information:");
    FINANCIAL_LABELS.forEach(([key, label]) => {
      if (info.financial_information[key]) {
        lines.push(`- ${label}: ${info.financial_information[key]}`);
      }
    });
    info.financial_information.additional_items?.forEach((item) => {
      lines.push(`- ${item.label}: ${item.value}`);
    });
  }

  if (hasContactInfo(info.contact_information)) {
    const ci = info.contact_information;
    lines.push("", "Contact Information:");
    if (ci.emails?.length) lines.push(`- Emails: ${ci.emails.join(", ")}`);
    if (ci.phone_numbers?.length) lines.push(`- Phones: ${ci.phone_numbers.join(", ")}`);
    if (ci.postal_addresses?.length) lines.push(`- Addresses: ${ci.postal_addresses.join(" | ")}`);
    if (ci.websites?.length) lines.push(`- Websites: ${ci.websites.join(", ")}`);
  }

  if (info.other_important_details?.length) {
    lines.push("", "Other Important Details:");
    info.other_important_details.forEach((item) => {
      lines.push(`- [${item.category}] ${item.label}: ${item.value}`);
    });
  }

  if (result.page_references?.length) {
    lines.push(
      "",
      `Source Pages: ${result.page_references.map((r) => `Page ${r.page_number}`).join(", ")}`
    );
  }

  return lines.join("\n");
}

function CertaintyBadge({ certainty }) {
  const isInferred = certainty === "inferred";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
        isInferred
          ? "bg-amber-100 text-amber-800"
          : "bg-emerald-50 text-emerald-700"
      }`}
    >
      {isInferred ? "Inferred" : "Explicit"}
    </span>
  );
}

function InlinePageButtons({ pageNumbers, onSelectPage }) {
  if (!pageNumbers || pageNumbers.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {pageNumbers.map((pageNum) => (
        <button
          key={`inline-page-${pageNum}`}
          type="button"
          onClick={() => onSelectPage(pageNum, "Extracted field reference")}
          className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50/60 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 hover:border-violet-400 hover:bg-violet-100"
        >
          <BookOpen className="h-3 w-3" aria-hidden="true" />
          <span>p.{pageNum}</span>
        </button>
      ))}
    </span>
  );
}

export default function ExtractInfoPage() {
  const [aiStatus, setAiStatus] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [activePageRef, setActivePageRef] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      try {
        const data = await getAiChatStatus();
        if (!cancelled) {
          setAiStatus(data);
        }
      } catch {
        // Surface failure on action if status endpoint is unreachable
      }
    }
    loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  function handleSelectDocument(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
    setCopied(false);
  }

  async function handleExtract(event) {
    event.preventDefault();
    if (!selectedDoc || isExtracting || isByokBlocked) return;

    setIsExtracting(true);
    setError("");
    setResult(null);
    setCopied(false);

    try {
      const response = await extractPdfInformation(selectedDoc.id);
      setResult(response);
    } catch (err) {
      setError(err?.message || "Unable to extract key information from this PDF.");
    } finally {
      setIsExtracting(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildReadableExtractionText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy is unavailable in this browser context.");
    }
  }

  function handleDownloadJson() {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const stem = (result.document_filename || "extracted_info").replace(/\.pdf$/i, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${stem}_extracted_info.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function openPageModal(pageNumber, note = "Extracted document content") {
    if (!result) return;
    const matchingRef = result.page_references?.find(
      (r) => r.page_number === pageNumber
    );
    setActivePageRef({
      document_id: result.document_id,
      document_filename: result.document_filename,
      page_number: pageNumber,
      source_type: matchingRef?.source_type || "digital_text",
      excerpt: matchingRef?.note || note,
    });
  }

  const info = result?.extracted_information || {};
  const showDocDetails = hasDocDetails(info.document_details);
  const showEntities = Boolean(info.people_and_organizations?.length);
  const showDates = Boolean(info.important_dates?.length);
  const showFinancials = hasFinancialInfo(info.financial_information);
  const showContacts = hasContactInfo(info.contact_information);
  const showOther = Boolean(info.other_important_details?.length);
  const hasAnySection =
    showDocDetails ||
    showEntities ||
    showDates ||
    showFinancials ||
    showContacts ||
    showOther;

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Document Intelligence"
        title="Extract Key Information"
        description="Extract structured entities, dates, financial amounts, contacts, and document identifiers with verified page references using your personal OpenAI API key."
        icon={<ScanSearch className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {isByokBlocked && (
          <div
            role="status"
            className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">
                  {!aiStatus.encryption_configured
                    ? "Server encryption key is not configured yet."
                    : "Your OpenAI API key is required for Key Information Extraction."}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {!aiStatus.encryption_configured
                    ? "An administrator must configure AI_ENCRYPTION_KEY on the backend before user API keys can be used."
                    : `DocuMate AI uses Bring Your Own Key (BYOK). Add your OpenAI API key in AI Settings to extract data using ${aiStatus.llm_model}.`}
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm" className="shrink-0">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Configure OpenAI API Key</span>
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel */}
          <aside className="space-y-6 lg:col-span-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">1. Select PDF Document</h2>
                <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
                  Private Library
                </span>
              </div>
              <DocumentSelector
                multiple={false}
                selectedIds={selectedDoc ? [selectedDoc.id] : []}
                onSelectSingle={handleSelectDocument}
              />
            </section>

            <form
              onSubmit={handleExtract}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <h2 className="text-sm font-bold text-slate-900">
                2. Extract Structured Information
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Automatically detects relevant categories—people, organizations, dates,
                financials, contacts, and reference IDs—without inventing missing fields.
              </p>

              {selectedDoc && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
                  <p className="truncate font-semibold text-slate-900" title={selectedDoc.original_filename}>
                    {selectedDoc.original_filename}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {selectedDoc.page_count} pages · {formatFileSize(selectedDoc.file_size)}
                  </p>
                </div>
              )}

              <div className="mt-5">
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="w-full"
                  disabled={!selectedDoc || isByokBlocked || isExtracting}
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Extracting Information...</span>
                    </>
                  ) : (
                    <>
                      <ScanSearch className="h-4 w-4" aria-hidden="true" />
                      <span>Extract Information</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          </aside>

          {/* Right Panel */}
          <main className="space-y-6 lg:col-span-8">
            {error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {error.toLowerCase().includes("api key") && (
                  <Button to="/settings/ai" variant="outline" size="sm">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open AI Settings</span>
                  </Button>
                )}
              </div>
            )}

            {isExtracting && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
                <Loader2
                  className="h-10 w-10 animate-spin text-violet-600"
                  aria-hidden="true"
                />
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  Extracting Structured Information...
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Scanning document text (with automatic OCR for scanned pages) and verifying
                  page references against your PDF.
                </p>
              </section>
            )}

            {!isExtracting && !result && (
              <section className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {selectedDoc
                    ? `Ready to analyze ${selectedDoc.original_filename}`
                    : "Select a PDF to Extract Key Information"}
                </h3>
                <p className="mt-2 max-w-md text-sm text-slate-600">
                  Pick a contract, invoice, form, or report on the left and click{" "}
                  <strong>Extract Information</strong> to retrieve verified structured data.
                </p>
              </section>
            )}

            {!isExtracting && result && (
              <div className="space-y-5">
                {/* Result Header */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {result.document_type && (
                          <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                            {result.document_type}
                          </span>
                        )}
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {result.total_pages} pages ({result.digital_pages_count} digital ·{" "}
                          {result.ocr_pages_count} OCR)
                        </span>
                        {result.map_reduce_used && (
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                            Multi-Batch Extraction
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 truncate text-lg font-bold text-slate-900">
                        {result.document_filename}
                      </h2>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleCopy}
                      >
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Text</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleDownloadJson}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download JSON</span>
                      </Button>
                    </div>
                  </div>

                  {(result.insufficient_information || !hasAnySection) && (
                    <div
                      role="status"
                      className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>
                        No structured key information fields were found in this document. Missing
                        values are omitted rather than invented.
                      </span>
                    </div>
                  )}
                </section>

                {/* Document Details */}
                {showDocDetails && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-blue-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">Document Details</h3>
                    </div>
                    <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {DOC_DETAIL_LABELS.map(([key, label]) =>
                        info.document_details[key] ? (
                          <div
                            key={key}
                            className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"
                          >
                            <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                              {label}
                            </dt>
                            <dd className="mt-1 text-sm font-medium text-slate-900">
                              {info.document_details[key]}
                            </dd>
                          </div>
                        ) : null
                      )}
                    </dl>
                  </section>
                )}

                {/* People & Organizations */}
                {showEntities && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-violet-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        People & Organizations
                      </h3>
                    </div>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {info.people_and_organizations.map((ent, idx) => (
                        <li
                          key={`ent-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">{ent.name}</span>
                            {ent.role && (
                              <span className="ml-2 text-xs text-slate-500">· {ent.role}</span>
                            )}
                            <span className="ml-2 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 uppercase">
                              {ent.category.replace(/_/g, " ")}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <CertaintyBadge certainty={ent.certainty} />
                            <InlinePageButtons
                              pageNumbers={ent.page_numbers}
                              onSelectPage={openPageModal}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Important Dates */}
                {showDates && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">Important Dates</h3>
                    </div>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {info.important_dates.map((dt, idx) => (
                        <li
                          key={`dt-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                        >
                          <div>
                            <span className="text-xs font-semibold text-slate-500 uppercase">
                              {dt.label}:
                            </span>{" "}
                            <span className="font-semibold text-slate-900">{dt.value}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <CertaintyBadge certainty={dt.certainty} />
                            <InlinePageButtons
                              pageNumbers={dt.page_numbers}
                              onSelectPage={openPageModal}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Financial Information */}
                {showFinancials && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Wallet className="h-4 w-4 text-blue-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Financial Information
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <CertaintyBadge certainty={info.financial_information.certainty} />
                        <InlinePageButtons
                          pageNumbers={info.financial_information.page_numbers}
                          onSelectPage={openPageModal}
                        />
                      </div>
                    </div>
                    <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {FINANCIAL_LABELS.map(([key, label]) =>
                        info.financial_information[key] ? (
                          <div
                            key={key}
                            className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"
                          >
                            <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                              {label}
                            </dt>
                            <dd className="mt-1 text-sm font-semibold text-slate-900">
                              {info.financial_information[key]}
                            </dd>
                          </div>
                        ) : null
                      )}
                    </dl>
                  </section>
                )}

                {/* Contact Information */}
                {showContacts && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Mail className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Contact Information
                        </h3>
                      </div>
                      <InlinePageButtons
                        pageNumbers={info.contact_information.page_numbers}
                        onSelectPage={openPageModal}
                      />
                    </div>
                    <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
                      {info.contact_information.emails?.length > 0 && (
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                            Email Addresses
                          </dt>
                          <dd className="mt-1 space-y-1 font-medium text-slate-900">
                            {info.contact_information.emails.map((v) => (
                              <div key={v}>{v}</div>
                            ))}
                          </dd>
                        </div>
                      )}
                      {info.contact_information.phone_numbers?.length > 0 && (
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                            Phone Numbers
                          </dt>
                          <dd className="mt-1 space-y-1 font-medium text-slate-900">
                            {info.contact_information.phone_numbers.map((v) => (
                              <div key={v}>{v}</div>
                            ))}
                          </dd>
                        </div>
                      )}
                      {info.contact_information.postal_addresses?.length > 0 && (
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                            Postal Addresses
                          </dt>
                          <dd className="mt-1 space-y-1 font-medium text-slate-900">
                            {info.contact_information.postal_addresses.map((v) => (
                              <div key={v}>{v}</div>
                            ))}
                          </dd>
                        </div>
                      )}
                      {info.contact_information.websites?.length > 0 && (
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <dt className="text-[11px] font-semibold text-slate-500 uppercase">
                            Websites
                          </dt>
                          <dd className="mt-1 space-y-1 font-medium text-slate-900">
                            {info.contact_information.websites.map((v) => (
                              <div key={v}>{v}</div>
                            ))}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}

                {/* Other Important Details */}
                {showOther && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <Hash className="h-4 w-4 text-slate-700" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Other Important Details
                      </h3>
                    </div>
                    <ul className="mt-3 divide-y divide-slate-100">
                      {info.other_important_details.map((item, idx) => (
                        <li
                          key={`other-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                        >
                          <div>
                            <span className="mr-2 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 uppercase">
                              {item.category}
                            </span>
                            <span className="font-semibold text-slate-800">{item.label}:</span>{" "}
                            <span className="text-slate-900">{item.value}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <CertaintyBadge certainty={item.certainty} />
                            <InlinePageButtons
                              pageNumbers={item.page_numbers}
                              onSelectPage={openPageModal}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Source Page References */}
                {result.page_references?.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <BookOpen className="h-4 w-4 text-violet-600" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Source Page References
                      </h3>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Click any page reference to inspect the rendered PDF page.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {result.page_references.map((ref) => (
                        <button
                          key={`ext-page-${ref.page_number}`}
                          type="button"
                          onClick={() => openPageModal(ref.page_number, ref.note)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50/50 px-3 py-1.5 text-xs font-semibold text-violet-800 transition-colors hover:border-violet-400 hover:bg-violet-100/70"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Page {ref.page_number}</span>
                          {ref.note && (
                            <span className="max-w-[180px] truncate font-normal text-slate-600">
                              — {ref.note}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <CitedPagePreviewModal
        citation={activePageRef}
        onClose={() => setActivePageRef(null)}
      />
    </div>
  );
}
