import { useState } from "react";
import { CheckCircle2, Download, FileText, FolderOpen } from "lucide-react";
import { downloadDocument } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";
import Button from "./Button";

export default function OrganizationResultCard({
  title = "PDF Ready",
  documents = [],
}) {
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadError, setDownloadError] = useState("");

  if (!documents || documents.length === 0) {
    return null;
  }

  async function handleDownload(doc) {
    setDownloadError("");
    setDownloadingId(doc.id);
    try {
      await downloadDocument(doc.id, doc.original_filename);
    } catch (err) {
      setDownloadError(err.message || "Unable to download generated PDF.");
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <div
      role="status"
      className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
          <CheckCircle2
            className="h-5 w-5 shrink-0 text-emerald-600"
            aria-hidden="true"
          />
          <span>{title}</span>
        </div>

        <Button to="/documents" variant="outline" size="sm">
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          <span>My Documents</span>
        </Button>
      </div>

      {downloadError && (
        <p className="mt-3 text-xs font-medium text-rose-700">
          {downloadError}
        </p>
      )}

      <ul className="mt-4 space-y-2.5">
        {documents.map((doc) => (
          <li
            key={doc.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-white p-3.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {doc.original_filename}
                </p>
                <p className="text-xs text-slate-500">
                  {doc.page_count} {doc.page_count === 1 ? "page" : "pages"} •{" "}
                  {formatFileSize(doc.file_size)}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={downloadingId === doc.id}
              onClick={() => handleDownload(doc)}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>
                {downloadingId === doc.id ? "Downloading..." : "Download PDF"}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
