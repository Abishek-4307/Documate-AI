import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
} from "lucide-react";
import Button from "../components/Button";
import DocumentDetailsModal from "../components/DocumentDetailsModal";
import PageHeader from "../components/PageHeader";
import {
  deleteDocument,
  downloadDocument,
  getDocumentDetails,
  listDocuments,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const PAGE_SIZE = 10;

export default function MyDocumentsPage() {
  const [documents, setDocuments] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selectedDocument, setSelectedDocument] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const loadDocuments = useCallback(async (targetPage) => {
    setIsLoading(true);
    setError("");
    try {
      const data = await listDocuments({
        page: targetPage,
        pageSize: PAGE_SIZE,
      });
      setDocuments(data.items || []);
      setTotal(data.total || 0);
      setPage(data.page || targetPage);
      setTotalPages(data.total_pages || 1);
    } catch (err) {
      setError(err.message || "Unable to load your documents.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments(page);
  }, [loadDocuments, page]);

  async function handleViewDetails(doc) {
    setActionError("");
    try {
      const freshDetails = await getDocumentDetails(doc.id);
      setSelectedDocument(freshDetails);
    } catch (err) {
      setActionError(err.message || "Unable to load document details.");
    }
  }

  async function handleDownload(doc) {
    if (downloadingId) return;
    setActionError("");
    setDownloadingId(doc.id);
    try {
      await downloadDocument(doc.id, doc.original_filename);
    } catch (err) {
      setActionError(err.message || "Unable to download document.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleDelete(doc) {
    if (deletingId) return;
    setActionError("");
    setDeletingId(doc.id);
    try {
      await deleteDocument(doc.id);
      setConfirmDeleteId(null);
      if (selectedDocument?.id === doc.id) {
        setSelectedDocument(null);
      }
      const nextPage =
        documents.length === 1 && page > 1 ? page - 1 : page;
      if (nextPage !== page) {
        setPage(nextPage);
      } else {
        await loadDocuments(page);
      }
    } catch (err) {
      setActionError(err.message || "Unable to delete document.");
    } finally {
      setDeletingId(null);
    }
  }

  function formatDate(isoDate) {
    if (!isoDate) return "—";
    return new Date(isoDate).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="Document Library"
        title="My Documents"
        description="Manage your uploaded PDFs, inspect file metadata, download copies, or delete documents anytime."
        icon={<FolderOpen className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm font-medium text-slate-600">
            {total === 0
              ? "No documents stored"
              : `Showing ${documents.length} of ${total} ${
                  total === 1 ? "document" : "documents"
                }`}
          </p>
          <Button to="/upload" variant="primary" size="md">
            <UploadCloud className="h-4 w-4" aria-hidden="true" />
            <span>Upload PDF</span>
          </Button>
        </div>

        {actionError && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{actionError}</span>
          </div>
        )}

        {isLoading ? (
          <div
            role="status"
            className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50/60 px-6 py-20 text-center"
          >
            <Loader2
              className="h-8 w-8 animate-spin text-blue-600"
              aria-hidden="true"
            />
            <p className="mt-3 text-sm font-medium text-slate-600">
              Loading your documents...
            </p>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-12 text-center"
          >
            <AlertCircle
              className="mx-auto h-10 w-10 text-rose-600"
              aria-hidden="true"
            />
            <h2 className="mt-3 text-lg font-semibold text-slate-900">
              Unable to load documents
            </h2>
            <p className="mt-1 text-sm text-rose-800">{error}</p>
            <div className="mt-5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadDocuments(page)}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Try Again</span>
              </Button>
            </div>
          </div>
        ) : documents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-16 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <FileText className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-slate-900">
              You haven&apos;t uploaded any PDFs yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
              Upload a PDF to view its page count, file size, and download it
              securely from any device.
            </p>
            <div className="mt-6">
              <Button to="/upload" variant="primary" size="md">
                <UploadCloud className="h-4 w-4" aria-hidden="true" />
                <span>Upload Your First PDF</span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
              <ul className="divide-y divide-slate-100">
                {documents.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex flex-col justify-between gap-4 p-5 transition-colors hover:bg-slate-50/60 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-4">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                        <FileText className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => handleViewDetails(doc)}
                          className="block max-w-full truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-600"
                          title={doc.original_filename}
                        >
                          {doc.original_filename}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span>{formatFileSize(doc.file_size)}</span>
                          <span>•</span>
                          <span>
                            {doc.page_count}{" "}
                            {doc.page_count === 1 ? "page" : "pages"}
                          </span>
                          <span>•</span>
                          <span>Uploaded {formatDate(doc.created_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`View details for ${doc.original_filename}`}
                        onClick={() => handleViewDetails(doc)}
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" />
                        <span>Details</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={downloadingId === doc.id}
                        aria-label={`Download ${doc.original_filename}`}
                        onClick={() => handleDownload(doc)}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {downloadingId === doc.id
                            ? "Downloading..."
                            : "Download"}
                        </span>
                      </Button>

                      {confirmDeleteId === doc.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === doc.id}
                            onClick={() => handleDelete(doc)}
                            className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            {deletingId === doc.id
                              ? "Deleting..."
                              : "Confirm"}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === doc.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete ${doc.original_filename}`}
                          onClick={() => setConfirmDeleteId(doc.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {totalPages > 1 && (
              <nav
                aria-label="Documents pagination"
                className="mt-6 flex items-center justify-between"
              >
                <p className="text-xs text-slate-500">
                  Page {page} of {totalPages}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Previous</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() =>
                      setPage((prev) => Math.min(totalPages, prev + 1))
                    }
                  >
                    <span>Next</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </nav>
            )}
          </>
        )}
      </div>

      <DocumentDetailsModal
        documentItem={selectedDocument}
        onClose={() => setSelectedDocument(null)}
        onDownload={handleDownload}
        isDownloading={Boolean(
          selectedDocument && downloadingId === selectedDocument.id
        )}
      />
    </div>
  );
}
