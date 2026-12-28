import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileText,
  FolderInput,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import Button from "../components/Button";
import DocumentDetailsModal from "../components/DocumentDetailsModal";
import DocumentFoldersSidebar from "../components/DocumentFoldersSidebar";
import PageHeader from "../components/PageHeader";
import PdfPreviewModal from "../components/PdfPreviewModal";
import * as api from "../services/api";
import {
  createFolder,
  deleteDocument,
  deleteFolder,
  downloadDocument,
  favoriteDocument,
  getDocumentDetails,
  listDocuments,
  moveDocumentsToFolder,
  renameFolder,
  unfavoriteDocument,
  updateDocument,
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

  // Search, Filters, Sorting & Organization State
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [originFilter, setOriginFilter] = useState("all");
  const [fileTypeFilter, setFileTypeFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortOption, setSortOption] = useState("created_at:desc");
  const [folderView, setFolderView] = useState("all"); // "all" | "favorites" | "root" | "folder"
  const [selectedFolderId, setSelectedFolderId] = useState("");

  // Folders state
  const [folders, setFolders] = useState([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);

  // Modals & Item Action States
  const [selectedDocument, setSelectedDocument] = useState(null);
  const [previewDocument, setPreviewDocument] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [togglingFavId, setTogglingFavId] = useState("");
  const [renamingDocId, setRenamingDocId] = useState("");
  const [renameDraft, setRenameDraft] = useState("");
  const [isSavingRename, setIsSavingRename] = useState(false);
  const [movingDocId, setMovingDocId] = useState("");

  const hasActiveFilters =
    Boolean(appliedSearch) ||
    originFilter !== "all" ||
    fileTypeFilter !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    folderView !== "all";

  const refreshFolders = useCallback(async () => {
    try {
      const listFoldersFn = api.listFolders;
      if (typeof listFoldersFn !== "function") return;
      setIsLoadingFolders(true);
      const res = await listFoldersFn();
      setFolders(res?.items || []);
    } catch {
      // Non-fatal; folder list errors or mocked subsets shouldn't block document listing
    } finally {
      setIsLoadingFolders(false);
    }
  }, []);

  const loadDocuments = useCallback(
    async (targetPage) => {
      setIsLoading(true);
      setError("");
      try {
        const [sortBy, sortOrder] = sortOption.split(":");
        const params = { page: targetPage, pageSize: PAGE_SIZE };
        if (appliedSearch) params.search = appliedSearch;
        if (originFilter !== "all") params.origin = originFilter;
        if (fileTypeFilter !== "all") params.fileType = fileTypeFilter;
        if (dateFrom) params.dateFrom = dateFrom;
        if (dateTo) params.dateTo = dateTo;
        if (folderView === "favorites") params.favoritesOnly = true;
        else if (folderView === "root") params.rootOnly = true;
        else if (folderView === "folder" && selectedFolderId) {
          params.folderId = selectedFolderId;
        }
        if (sortOption !== "created_at:desc") {
          params.sortBy = sortBy;
          params.sortOrder = sortOrder;
        }

        const data = await listDocuments(params);
        setDocuments(data.items || []);
        setTotal(data.total || 0);
        setPage(data.page || targetPage);
        setTotalPages(data.total_pages || 1);
      } catch (err) {
        setError(err.message || "Unable to load your documents.");
      } finally {
        setIsLoading(false);
      }
    },
    [
      appliedSearch,
      originFilter,
      fileTypeFilter,
      dateFrom,
      dateTo,
      sortOption,
      folderView,
      selectedFolderId,
    ]
  );

  useEffect(() => {
    refreshFolders();
  }, [refreshFolders]);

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
      refreshFolders();
      const nextPage = documents.length === 1 && page > 1 ? page - 1 : page;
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

  async function handleToggleFavorite(doc) {
    if (togglingFavId) return;
    setActionError("");
    setTogglingFavId(doc.id);
    try {
      const updated = doc.is_favorite
        ? await unfavoriteDocument(doc.id)
        : await favoriteDocument(doc.id);
      if (folderView === "favorites" && !updated.is_favorite) {
        await loadDocuments(page);
      } else {
        setDocuments((prev) =>
          prev.map((d) => (d.id === doc.id ? { ...d, ...updated } : d))
        );
      }
    } catch (err) {
      setActionError(err?.message || "Unable to update favorite status.");
    } finally {
      setTogglingFavId("");
    }
  }

  async function handleRenameSubmit(e, doc) {
    e.preventDefault();
    const cleaned = renameDraft.trim();
    if (!cleaned || isSavingRename) return;
    setActionError("");
    setIsSavingRename(true);
    try {
      const updated = await updateDocument(doc.id, {
        original_filename: cleaned,
      });
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, ...updated } : d))
      );
      setRenamingDocId("");
      setRenameDraft("");
    } catch (err) {
      setActionError(err?.message || "Unable to rename document.");
    } finally {
      setIsSavingRename(false);
    }
  }

  async function handleMoveDocToFolder(docId, nextFolderId) {
    if (movingDocId || typeof moveDocumentsToFolder !== "function") return;
    setActionError("");
    setMovingDocId(docId);
    try {
      await moveDocumentsToFolder(nextFolderId || null, [docId]);
      await Promise.all([loadDocuments(page), refreshFolders()]);
    } catch (err) {
      setActionError(err?.message || "Unable to move document to folder.");
    } finally {
      setMovingDocId("");
    }
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  }

  function handleResetFilters() {
    setSearchInput("");
    setAppliedSearch("");
    setOriginFilter("all");
    setFileTypeFilter("all");
    setDateFrom("");
    setDateTo("");
    setSortOption("created_at:desc");
    setFolderView("all");
    setSelectedFolderId("");
    setPage(1);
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
    <div className="flex-1 bg-slate-50/30">
      <PageHeader
        badge="Document Library"
        title="My Documents"
        description="Search, preview, favorite, rename, organize into folders, and download your uploaded and generated PDFs."
        icon={<FolderOpen className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm font-medium text-slate-600">
            {total === 0
              ? "No documents stored"
              : `Showing ${documents.length} of ${total} ${
                  total === 1 ? "document" : "documents"
                }`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetFilters}
              >
                Clear Filters
              </Button>
            )}
            <Button to="/upload" variant="primary" size="md">
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              <span>Upload PDF</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Folders & Favorites Sidebar */}
          <div className="lg:col-span-3">
            <DocumentFoldersSidebar
              folders={folders}
              activeView={folderView}
              activeFolderId={selectedFolderId}
              isLoading={isLoadingFolders}
              onSelectView={(view, fId) => {
                setFolderView(view);
                setSelectedFolderId(fId || "");
                setPage(1);
              }}
              onCreateFolder={async (name) => {
                await createFolder(name);
                await refreshFolders();
              }}
              onRenameFolder={async (folderId, name) => {
                await renameFolder(folderId, name);
                await Promise.all([refreshFolders(), loadDocuments(page)]);
              }}
              onDeleteFolder={async (folderId) => {
                await deleteFolder(folderId);
                if (folderView === "folder" && selectedFolderId === folderId) {
                  setFolderView("all");
                  setSelectedFolderId("");
                  setPage(1);
                }
                await Promise.all([refreshFolders(), loadDocuments(page)]);
              }}
            />
          </div>

          {/* Search, Filters & Document Listing */}
          <div className="space-y-4 lg:col-span-9">
            {/* Search & Filter Toolbar */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <form
                onSubmit={handleSearchSubmit}
                className="flex flex-wrap items-center gap-2"
              >
                <div className="relative min-w-[200px] flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search documents by filename..."
                    aria-label="Search documents by filename"
                    className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <Button type="submit" variant="outline" size="sm">
                  Search
                </Button>
              </form>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div>
                  <label htmlFor="doc-origin-filter" className="block text-[11px] font-semibold text-slate-500">
                    Source
                  </label>
                  <select
                    id="doc-origin-filter"
                    value={originFilter}
                    onChange={(e) => {
                      setOriginFilter(e.target.value);
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="all">All Sources</option>
                    <option value="uploaded">Uploaded Originals</option>
                    <option value="generated">Generated Outputs</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="doc-type-filter" className="block text-[11px] font-semibold text-slate-500">
                    File Type
                  </label>
                  <select
                    id="doc-type-filter"
                    value={fileTypeFilter}
                    onChange={(e) => {
                      setFileTypeFilter(e.target.value);
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="all">All Types</option>
                    <option value="pdf">PDF (.pdf)</option>
                    <option value="archive">ZIP Archives</option>
                    <option value="image">Images</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="doc-date-from" className="block text-[11px] font-semibold text-slate-500">
                    From Date
                  </label>
                  <input
                    id="doc-date-from"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                  />
                </div>

                <div>
                  <label htmlFor="doc-date-to" className="block text-[11px] font-semibold text-slate-500">
                    To Date
                  </label>
                  <input
                    id="doc-date-to"
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                  />
                </div>

                <div>
                  <label htmlFor="doc-sort-select" className="block text-[11px] font-semibold text-slate-500">
                    Sort By
                  </label>
                  <select
                    id="doc-sort-select"
                    value={sortOption}
                    onChange={(e) => {
                      setSortOption(e.target.value);
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="created_at:desc">Newest First</option>
                    <option value="created_at:asc">Oldest First</option>
                    <option value="file_size:desc">Largest File First</option>
                    <option value="file_size:asc">Smallest File First</option>
                    <option value="original_filename:asc">Name (A–Z)</option>
                    <option value="original_filename:desc">Name (Z–A)</option>
                  </select>
                </div>
              </div>
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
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
                className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-20 text-center"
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
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <FileText className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-lg font-semibold text-slate-900">
                  {hasActiveFilters
                    ? "No matching documents found"
                    : "You haven't uploaded any PDFs yet"}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
                  {hasActiveFilters
                    ? "Adjust your search query, date filter, or selected folder to view other documents."
                    : "Upload a PDF to view its page count, file size, and download it securely from any device."}
                </p>
                <div className="mt-6">
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      onClick={handleResetFilters}
                    >
                      Clear Filters
                    </Button>
                  ) : (
                    <Button to="/upload" variant="primary" size="md">
                      <UploadCloud className="h-4 w-4" aria-hidden="true" />
                      <span>Upload Your First PDF</span>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
                  <ul className="divide-y divide-slate-100">
                    {documents.map((doc) => (
                      <li
                        key={doc.id}
                        className="flex flex-col justify-between gap-4 p-5 transition-colors hover:bg-slate-50/60 xl:flex-row xl:items-center"
                      >
                        <div className="flex min-w-0 items-start gap-3.5 sm:items-center">
                          <button
                            type="button"
                            disabled={togglingFavId === doc.id}
                            onClick={() => handleToggleFavorite(doc)}
                            aria-label={
                              doc.is_favorite
                                ? `Remove ${doc.original_filename} from favorites`
                                : `Mark ${doc.original_filename} as favorite`
                            }
                            className="mt-1 rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-500 sm:mt-0"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                doc.is_favorite
                                  ? "fill-amber-400 text-amber-500"
                                  : ""
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                            <FileText className="h-5 w-5" aria-hidden="true" />
                          </span>

                          <div className="min-w-0 flex-1">
                            {renamingDocId === doc.id ? (
                              <form
                                onSubmit={(e) => handleRenameSubmit(e, doc)}
                                className="flex flex-wrap items-center gap-1.5"
                              >
                                <input
                                  type="text"
                                  maxLength={255}
                                  value={renameDraft}
                                  autoFocus
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  aria-label="New document filename"
                                  className="min-w-[200px] rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
                                />
                                <button
                                  type="submit"
                                  disabled={!renameDraft.trim() || isSavingRename}
                                  aria-label="Save filename"
                                  className="rounded-lg bg-blue-600 p-1.5 text-white hover:bg-blue-700 disabled:opacity-50"
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingDocId("")}
                                  aria-label="Cancel rename"
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </form>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleViewDetails(doc)}
                                  className="block max-w-full truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-600"
                                  title={doc.original_filename}
                                >
                                  {doc.original_filename}
                                </button>
                                {doc.is_generated && (
                                  <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                                    Generated
                                  </span>
                                )}
                                {doc.folder_name && (
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                                    Folder: {doc.folder_name}
                                  </span>
                                )}
                              </div>
                            )}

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

                        <div className="flex flex-wrap items-center gap-1.5">
                          {folders.length > 0 && (
                            <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600">
                              <FolderInput className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                              <span className="sr-only">Move to folder</span>
                              <select
                                aria-label={`Move ${doc.original_filename} to folder`}
                                value={doc.folder_id || ""}
                                disabled={movingDocId === doc.id}
                                onChange={(e) =>
                                  handleMoveDocToFolder(doc.id, e.target.value)
                                }
                                className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none"
                              >
                                <option value="">Unfiled (Root)</option>
                                {folders.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    {f.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Preview ${doc.original_filename}`}
                            onClick={() => setPreviewDocument(doc)}
                          >
                            <BookOpen className="h-4 w-4" aria-hidden="true" />
                            <span>Preview</span>
                          </Button>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Rename ${doc.original_filename}`}
                            onClick={() => {
                              setRenamingDocId(doc.id);
                              setRenameDraft(doc.original_filename);
                            }}
                          >
                            <Edit3 className="h-4 w-4" aria-hidden="true" />
                          </Button>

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
        </div>
      </div>

      <DocumentDetailsModal
        documentItem={selectedDocument}
        onClose={() => setSelectedDocument(null)}
        onDownload={handleDownload}
        isDownloading={Boolean(
          selectedDocument && downloadingId === selectedDocument.id
        )}
      />

      <PdfPreviewModal
        documentItem={previewDocument}
        onClose={() => setPreviewDocument(null)}
      />
    </div>
  );
}
