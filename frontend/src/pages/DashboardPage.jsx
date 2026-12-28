import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  BrainCircuit,
  Clock,
  Download,
  FilePenLine,
  FileText,
  FolderOpen,
  History,
  KeyRound,
  Languages,
  Layers,
  LayoutDashboard,
  Loader2,
  MessageSquareText,
  Minimize2,
  RefreshCw,
  Scissors,
  Sparkles,
  Star,
  UploadCloud,
  Workflow,
} from "lucide-react";
import { Link } from "react-router-dom";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import {
  downloadDocument,
  getAiChatStatus,
  getDashboardOverview,
} from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const QUICK_TOOLS = [
  { label: "Upload PDF", to: "/upload", icon: UploadCloud, tone: "blue" },
  { label: "My Documents", to: "/documents", icon: FolderOpen, tone: "slate" },
  { label: "Chat with PDF", to: "/tools/chat-with-pdf", icon: MessageSquareText, tone: "violet" },
  { label: "AI Research & Reports", to: "/tools/ai-research", icon: BookOpen, tone: "blue" },
  { label: "AI Workflows", to: "/tools/ai-workflows", icon: Workflow, tone: "violet" },
  { label: "Edit PDF", to: "/tools/edit-pdf", icon: FilePenLine, tone: "blue" },
  { label: "Translate PDF", to: "/tools/translate-pdf", icon: Languages, tone: "violet" },
  { label: "Merge / Compress", to: "/tools/merge-pdf", icon: Layers, tone: "blue" },
];

const ACTIVITY_LABELS = {
  ai_chat: "AI Chat",
  research_session: "Research Session",
  research_report: "PDF Report",
  translation: "Translation",
  document_analysis: "Document Analysis",
  workflow_execution: "Workflow Run",
};

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState(null);
  const [aiStatus, setAiStatus] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadingId, setDownloadingId] = useState("");

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const [ovRes, statusRes] = await Promise.allSettled([
        getDashboardOverview(),
        getAiChatStatus(),
      ]);
      if (ovRes.status === "fulfilled") {
        setOverview(ovRes.value);
      } else {
        setError(
          ovRes.reason?.message || "Unable to load your personal dashboard."
        );
      }
      if (statusRes.status === "fulfilled") {
        setAiStatus(statusRes.value);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  async function handleDownload(doc) {
    if (!doc || downloadingId) return;
    setDownloadingId(doc.id);
    try {
      await downloadDocument(doc.id, doc.original_filename);
    } catch {
      // ignore download error toast; keep UI responsive
    } finally {
      setDownloadingId("");
    }
  }

  const wfSummary = overview?.workflow_summary || {};
  const isByokBlocked = Boolean(aiStatus && !aiStatus.ai_configured);

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="Personal Workspace"
        title={`Welcome back${user?.full_name ? `, ${user.full_name}` : ""}`}
        description="Track your PDF library, organized folders, research sessions, generated reports, AI workflows, and recent activity."
        icon={<LayoutDashboard className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Button to="/upload" variant="primary" size="sm">
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              <span>Upload PDF</span>
            </Button>
            <Button to="/documents" variant="outline" size="sm">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              <span>Manage Library</span>
            </Button>
            <Button to="/tools/ai-research" variant="outline" size="sm">
              <BrainCircuit className="h-4 w-4 text-violet-600" aria-hidden="true" />
              <span>AI Research</span>
            </Button>
            <Button to="/history" variant="outline" size="sm">
              <History className="h-4 w-4 text-blue-600" aria-hidden="true" />
              <span>Full AI & Activity History</span>
            </Button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={loadDashboard}
            disabled={isLoading}
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        </div>

        {isByokBlocked && (
          <div
            role="status"
            className="flex flex-col justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Personal OpenAI API key (BYOK) not configured
                </p>
                <p className="text-xs text-amber-800">
                  Add your encrypted BYOK key in AI Settings to run AI Chat, Research, Reports, Translation, or Workflows.
                </p>
              </div>
            </div>
            <Button to="/settings/ai" variant="primary" size="sm">
              <span>Configure AI Key</span>
            </Button>
          </div>
        )}

        {isLoading && !overview ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-20 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading your personal dashboard...</span>
          </div>
        ) : error && !overview ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
              {error}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={loadDashboard}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {/* 1. Statistics Cards */}
            <section aria-label="Document & AI Statistics">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <StatCard
                  label="Uploaded PDFs"
                  value={overview?.total_uploaded_documents ?? 0}
                  accent="blue"
                />
                <StatCard
                  label="Generated PDFs"
                  value={overview?.total_generated_documents ?? 0}
                  accent="violet"
                />
                <StatCard
                  label="Processed PDFs"
                  value={overview?.total_documents_processed ?? 0}
                  accent="emerald"
                />
                <StatCard
                  label="Favorites"
                  value={overview?.favorite_documents_count ?? 0}
                  accent="amber"
                />
                <StatCard
                  label="Research Sessions"
                  value={overview?.research_sessions_count ?? 0}
                  accent="blue"
                />
                <StatCard
                  label="Workflow Runs"
                  value={wfSummary.total_executions ?? 0}
                  accent="violet"
                />
              </div>
            </section>

            {/* 2. Quick Access Tools */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Quick Access to PDF & AI Tools
                </h2>
                <Link
                  to="/tools"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
                >
                  <span>Browse All Tools</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                {QUICK_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <Link
                      key={tool.to}
                      to={tool.to}
                      className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-center text-xs font-semibold text-slate-800 transition-all hover:border-blue-300 hover:bg-blue-50/40"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white text-blue-600 shadow-2xs">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="line-clamp-1">{tool.label}</span>
                    </Link>
                  );
                })}
              </div>
            </section>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* 3. Recent Documents */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-6">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent Documents
                    </h2>
                    <p className="text-xs text-slate-500">
                      Latest uploaded and generated PDFs ({overview?.total_documents ?? 0} total)
                    </p>
                  </div>
                  <Link
                    to="/documents"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
                  >
                    <span>Open Library</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {!overview?.recent_documents?.length ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No documents uploaded or generated yet.{" "}
                    <Link to="/upload" className="font-semibold text-blue-600 underline">
                      Upload your first PDF
                    </Link>
                    .
                  </div>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100">
                    {overview.recent_documents.map((doc) => (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between gap-3 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                            <FileText className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p
                                className="truncate text-sm font-semibold text-slate-900"
                                title={doc.original_filename}
                              >
                                {doc.original_filename}
                              </p>
                              {doc.is_favorite && (
                                <Star
                                  className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500"
                                  aria-label="Favorite"
                                />
                              )}
                            </div>
                            <p className="text-xs text-slate-500">
                              {doc.is_generated ? "Generated" : "Uploaded"} •{" "}
                              {doc.page_count}p • {formatFileSize(doc.file_size)}
                              {doc.folder_name ? ` • Folder: ${doc.folder_name}` : ""}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={downloadingId === doc.id}
                          onClick={() => handleDownload(doc)}
                          aria-label={`Download ${doc.original_filename}`}
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 4. Recent Research Sessions & Workflow Summary */}
              <div className="space-y-6 lg:col-span-6">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Workflow Execution Summary
                      </h2>
                      <p className="text-xs text-slate-500">
                        {wfSummary.enabled_workflows ?? 0} enabled of{" "}
                        {wfSummary.total_workflows ?? 0} saved workflow(s)
                      </p>
                    </div>
                    <Link
                      to="/tools/ai-workflows"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:text-violet-900"
                    >
                      <span>Open Workflows</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-3 text-center text-xs">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                      <p className="text-lg font-bold text-emerald-800">
                        {wfSummary.completed_executions ?? 0}
                      </p>
                      <p className="text-emerald-700">Completed</p>
                    </div>
                    <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3">
                      <p className="text-lg font-bold text-blue-800">
                        {wfSummary.running_executions ?? 0}
                      </p>
                      <p className="text-blue-700">Running / Pending</p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                      <p className="text-lg font-bold text-rose-800">
                        {wfSummary.failed_executions ?? 0}
                      </p>
                      <p className="text-rose-700">Failed</p>
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Recent Research Sessions
                      </h2>
                      <p className="text-xs text-slate-500">
                        Multi-document Q&A and report workspaces
                      </p>
                    </div>
                    <Link
                      to="/tools/ai-research"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
                    >
                      <span>Open Research</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>

                  {!overview?.recent_research_sessions?.length ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No research sessions created yet.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {overview.recent_research_sessions.map((sess) => (
                        <li key={sess.id}>
                          <Link
                            to={`/tools/ai-research?sessionId=${sess.id}`}
                            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/40"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-900">
                                {sess.title}
                              </p>
                              <p className="text-slate-500">
                                {sess.document_count} PDFs • {sess.message_count} messages
                              </p>
                            </div>
                            <span className="shrink-0 text-[11px] text-slate-400">
                              {formatDateTime(sess.last_activity_at)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* 5. Recent AI Activities */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-6">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-violet-600" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent AI Activities
                    </h2>
                  </div>
                  <Link
                    to="/history"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
                  >
                    <span>All AI History</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {!overview?.recent_ai_activities?.length ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No AI chat, research, translation, or workflow activities recorded yet.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100">
                    {overview.recent_ai_activities.map((item) => (
                      <li key={item.id} className="py-3">
                        <Link
                          to={item.target_route}
                          className="flex items-start justify-between gap-3 rounded-lg transition-colors hover:bg-slate-50"
                        >
                          <div className="min-w-0">
                            <span className="inline-block rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                              {ACTIVITY_LABELS[item.activity_type] || item.activity_type}
                            </span>
                            <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                              {item.title}
                            </p>
                            <p className="truncate text-xs text-slate-500">
                              {item.description}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11px] text-slate-400">
                            {formatDateTime(item.created_at)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 6. Recent Activity Timeline */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-6">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-blue-600" aria-hidden="true" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent Activity Timeline
                    </h2>
                  </div>
                  <Link
                    to="/history?tab=timeline"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
                  >
                    <span>Full Timeline</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {!overview?.recent_timeline?.length ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Your activity timeline will appear as you upload, edit, organize, or analyze documents.
                  </p>
                ) : (
                  <ol className="mt-4 space-y-3 border-l-2 border-slate-200 pl-4">
                    {overview.recent_timeline.map((evt) => (
                      <li key={evt.id} className="relative">
                        <span className="absolute top-1.5 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-600" />
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900">
                              {evt.title}
                            </p>
                            <p className="text-xs text-slate-600">
                              {evt.description}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11px] text-slate-400">
                            {formatDateTime(evt.timestamp)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, accent }) {
  const toneClasses = {
    blue: "border-blue-100 bg-blue-50/40 text-blue-900",
    violet: "border-violet-100 bg-violet-50/40 text-violet-900",
    emerald: "border-emerald-100 bg-emerald-50/40 text-emerald-900",
    amber: "border-amber-100 bg-amber-50/40 text-amber-900",
  };
  return (
    <div
      className={`rounded-2xl border p-4 shadow-2xs ${
        toneClasses[accent] || toneClasses.blue
      }`}
    >
      <p className="text-2xl font-bold tracking-tight">{value}</p>
      <p className="mt-1 text-xs font-medium text-slate-600">{label}</p>
    </div>
  );
}
