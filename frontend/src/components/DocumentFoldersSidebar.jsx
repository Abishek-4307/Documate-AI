import { useState } from "react";
import {
  Check,
  Edit3,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import Button from "./Button";

export default function DocumentFoldersSidebar({
  folders = [],
  activeView = "all", // "all" | "favorites" | "root" | "folder"
  activeFolderId = "",
  isLoading = false,
  onSelectView,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}) {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [folderError, setFolderError] = useState("");

  const [editingFolderId, setEditingFolderId] = useState("");
  const [draftFolderName, setDraftFolderName] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);

  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleCreateSubmit(e) {
    e.preventDefault();
    const cleaned = newFolderName.trim();
    if (!cleaned || isCreating) return;
    setFolderError("");
    setIsCreating(true);
    try {
      await onCreateFolder?.(cleaned);
      setNewFolderName("");
      setShowCreateForm(false);
    } catch (err) {
      setFolderError(err?.message || "Unable to create folder.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRenameSubmit(e, folderId) {
    e.preventDefault();
    const cleaned = draftFolderName.trim();
    if (!cleaned || isRenaming) return;
    setFolderError("");
    setIsRenaming(true);
    try {
      await onRenameFolder?.(folderId, cleaned);
      setEditingFolderId("");
      setDraftFolderName("");
    } catch (err) {
      setFolderError(err?.message || "Unable to rename folder.");
    } finally {
      setIsRenaming(false);
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDeleteFolder || isDeleting) return;
    setFolderError("");
    setIsDeleting(true);
    try {
      await onDeleteFolder?.(confirmDeleteFolder.id);
      setConfirmDeleteFolder(null);
    } catch (err) {
      setFolderError(err?.message || "Unable to delete folder.");
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <aside
      aria-label="Personal Document Folders"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 className="text-sm font-bold text-slate-900">Collections & Folders</h2>
        <button
          type="button"
          onClick={() => {
            setFolderError("");
            setShowCreateForm((prev) => !prev);
          }}
          aria-label="Create new folder"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          <FolderPlus className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
          <span>New Folder</span>
        </button>
      </div>

      {folderError && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          {folderError}
        </div>
      )}

      {showCreateForm && (
        <form onSubmit={handleCreateSubmit} className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <label htmlFor="new-folder-name" className="block text-xs font-semibold text-slate-700">
            Folder Name
          </label>
          <input
            id="new-folder-name"
            type="text"
            maxLength={120}
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="e.g., Taxes 2026"
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newFolderName.trim() || isCreating}
              className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {isCreating ? "Creating..." : "Create"}
            </button>
          </div>
        </form>
      )}

      <nav className="mt-3 space-y-1">
        <button
          type="button"
          onClick={() => onSelectView?.("all", "")}
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
            activeView === "all"
              ? "bg-blue-50 text-blue-700"
              : "text-slate-700 hover:bg-slate-50"
          }`}
        >
          <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>All Documents</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView?.("favorites", "")}
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
            activeView === "favorites"
              ? "bg-amber-50 text-amber-800"
              : "text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Star className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>Favorites</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView?.("root", "")}
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
            activeView === "root"
              ? "bg-blue-50 text-blue-700"
              : "text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Folder className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Unfiled (Root)</span>
        </button>
      </nav>

      <div className="mt-4 border-t border-slate-100 pt-3">
        <p className="mb-2 px-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          My Folders ({folders.length})
        </p>

        {isLoading ? (
          <div className="flex items-center gap-2 px-2 py-3 text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading folders...</span>
          </div>
        ) : folders.length === 0 ? (
          <p className="px-2 py-2 text-xs text-slate-500">
            No custom folders yet. Create one to organize your PDFs.
          </p>
        ) : (
          <ul className="space-y-1">
            {folders.map((folder) => {
              const isSelected =
                activeView === "folder" && activeFolderId === folder.id;
              const isEditing = editingFolderId === folder.id;

              return (
                <li key={folder.id}>
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleRenameSubmit(e, folder.id)}
                      className="flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50/40 p-1.5"
                    >
                      <input
                        type="text"
                        maxLength={120}
                        value={draftFolderName}
                        autoFocus
                        onChange={(e) => setDraftFolderName(e.target.value)}
                        aria-label="Folder name"
                        className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                      />
                      <button
                        type="submit"
                        disabled={!draftFolderName.trim() || isRenaming}
                        aria-label="Save folder name"
                        className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingFolderId("")}
                        aria-label="Cancel folder rename"
                        className="rounded p-1 text-slate-500 hover:bg-slate-200"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </form>
                  ) : (
                    <div
                      className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
                        isSelected
                          ? "bg-blue-50 text-blue-800"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectView?.("folder", folder.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium"
                      >
                        <Folder
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSelected ? "text-blue-600" : "text-slate-400"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{folder.name}</span>
                        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {folder.document_count ?? 0}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFolderId(folder.id);
                            setDraftFolderName(folder.name);
                          }}
                          aria-label={`Rename folder ${folder.name}`}
                          className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFolder(folder)}
                          aria-label={`Delete folder ${folder.name}`}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {confirmDeleteFolder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-folder-title"
          onClick={() => !isDeleting && setConfirmDeleteFolder(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="confirm-delete-folder-title"
              className="text-base font-bold text-slate-900"
            >
              Delete Folder &ldquo;{confirmDeleteFolder.name}&rdquo;?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Your documents inside this folder will <strong>not</strong> be deleted—they will safely move back to <strong>Unfiled (Root)</strong>.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDeleteFolder(null)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="bg-rose-600 hover:bg-rose-700"
              >
                {isDeleting ? "Deleting..." : "Delete Folder"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
