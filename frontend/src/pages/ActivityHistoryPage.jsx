import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Clock,
  History,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";
import { listActivityTimeline, listAiHistory } from "../services/api";

const AI_TYPE_OPTIONS = [
  { value: "all", label: "All AI Activities" },
  { value: "ai_chat", label: "AI PDF Chat" },
  { value: "research_session", label: "Research Sessions" },
  { value: "research_report", label: "Generated PDF Reports" },
  { value: "translation", label: "Translations" },
  { value: "document_analysis", label: "Document Analysis" },
  { value: "workflow_execution", label: "Workflow Executions" },
];

const TIMELINE_CATEGORY_OPTIONS = [
  { value: "all", label: "All Categories" },
  { value: "document", label: "Documents" },
  { value: "editing", label: "PDF Editing" },
  { value: "conversion", label: "Conversions" },
  { value: "security", label: "PDF Security" },
  { value: "ocr", label: "OCR" },
  { value: "folder", label: "Folders" },
  { value: "ai_chat", label: "AI Chat" },
  { value: "research", label: "Research & Reports" },
  { value: "translation", label: "Translation & Analysis" },
  { value: "workflow", label: "Workflows" },
];

const AI_LABEL_MAP = Object.fromEntries(
  AI_TYPE_OPTIONS.map((o) => [o.value, o.label])
);

const TIMELINE_LABEL_MAP = Object.fromEntries(
  TIMELINE_CATEGORY_OPTIONS.map((o) => [o.value, o.label])
);

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString([], {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function ActivityHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab =
    searchParams.get("tab") === "timeline" ? "timeline" : "ai";

  const [activeTab, setActiveTab] = useState(initialTab);

  // Unified AI History state
  const [aiTypeFilter, setAiTypeFilter] = useState("all");
  const [aiSortOrder, setAiSortOrder] = useState("desc");
  const [aiPage, setAiPage] = useState(1);
  const [aiItems, setAiItems] = useState([]);
  const [aiTotal, setAiTotal] = useState(0);
  const [aiTotalPages, setAiTotalPages] = useState(0);
  const [isLoadingAi, setIsLoadingAi] = useState(true);
  const [aiError, setAiError] = useState("");

  // Timeline state
  const [tlCategoryFilter, setTlCategoryFilter] = useState("all");
  const [tlSortOrder, setTlSortOrder] = useState("desc");
  const [tlPage, setTlPage] = useState(1);
  const [tlItems, setTlItems] = useState([]);
  const [tlTotal, setTlTotal] = useState(0);
  const [tlTotalPages, setTlTotalPages] = useState(0);
  const [isLoadingTl, setIsLoadingTl] = useState(true);
  const [tlError, setTlError] = useState("");

  const loadAi = useCallback(
    async ({
      activityType = aiTypeFilter,
      sortOrder = aiSortOrder,
      page = aiPage,
    } = {}) => {
      setIsLoadingAi(true);
      setAiError("");
      try {
        const res = await listAiHistory({
          activityType,
          sortOrder,
          page,
          pageSize: 15,
        });
        setAiItems(res.items || []);
        setAiTotal(res.total || 0);
        setAiPage(res.page || page);
        setAiTotalPages(res.total_pages || 0);
      } catch (err) {
        setAiError(err?.message || "Unable to load unified AI activity history.");
      } finally {
        setIsLoadingAi(false);
      }
    },
    [aiTypeFilter, aiSortOrder, aiPage]
  );

  const loadTimeline = useCallback(
    async ({
      category = tlCategoryFilter,
      sortOrder = tlSortOrder,
      page = tlPage,
    } = {}) => {
      setIsLoadingTl(true);
      setTlError("");
      try {
        const res = await listActivityTimeline({
          category,
          sortOrder,
          page,
          pageSize: 20,
        });
        setTlItems(res.items || []);
        setTlTotal(res.total || 0);
        setTlPage(res.page || page);
        setTlTotalPages(res.total_pages || 0);
      } catch (err) {
        setTlError(err?.message || "Unable to load your activity timeline.");
      } finally {
        setIsLoadingTl(false);
      }
    },
    [tlCategoryFilter, tlSortOrder, tlPage]
  );

  useEffect(() => {
    loadAi();
    loadTimeline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function switchTab(nextTab) {
    setActiveTab(nextTab);
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (nextTab === "timeline") p.set("tab", "timeline");
        else p.delete("tab");
        return p;
      },
      { replace: true }
    );
  }

  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="Activity & History"
        title="AI History & Activity Timeline"
        description="Browse all your AI chats, research workspaces, generated PDF reports, translations, analyses, workflows, and document actions in one unified feed."
        icon={<History className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        {/* Top Tab Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div
            role="tablist"
            aria-label="History Views"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "ai"}
              onClick={() => switchTab("ai")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === "ai"
                  ? "bg-white text-violet-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>AI Activity History ({aiTotal})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "timeline"}
              onClick={() => switchTab("timeline")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === "timeline"
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>Activity Timeline ({tlTotal})</span>
            </button>
          </div>

          <Button to="/dashboard" variant="outline" size="sm">
            <span>Back to Dashboard</span>
          </Button>
        </div>

        {activeTab === "ai" ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label htmlFor="ai-history-type-filter" className="sr-only">
                    Filter by AI Activity Type
                  </label>
                  <select
                    id="ai-history-type-filter"
                    value={aiTypeFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAiTypeFilter(val);
                      setAiPage(1);
                      loadAi({
                        activityType: val,
                        sortOrder: aiSortOrder,
                        page: 1,
                      });
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    {AI_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ai-history-sort" className="sr-only">
                    Sort AI History by Date
                  </label>
                  <select
                    id="ai-history-sort"
                    value={aiSortOrder}
                    onChange={(e) => {
                      const ord = e.target.value;
                      setAiSortOrder(ord);
                      setAiPage(1);
                      loadAi({
                        activityType: aiTypeFilter,
                        sortOrder: ord,
                        page: 1,
                      });
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    <option value="desc">Newest First</option>
                    <option value="asc">Oldest First</option>
                  </select>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => loadAi()}
                disabled={isLoadingAi}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingAi ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            </div>

            {aiError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                <span>{aiError}</span>
              </div>
            )}

            {isLoadingAi && aiItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
                <span>Loading AI activity history...</span>
              </div>
            ) : aiItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
                <p className="text-sm font-bold text-slate-900">
                  No AI Activities Found
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Try another filter or start using AI Chat, Multi-Document Research, Translation, or Workflows.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {aiItems.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800">
                          {AI_LABEL_MAP[item.activity_type] || item.activity_type}
                        </span>
                        {item.status && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 uppercase">
                            {item.status}
                          </span>
                        )}
                        <span className="text-xs text-slate-400">
                          {formatDateTime(item.created_at)}
                        </span>
                      </div>
                      <h3 className="mt-1.5 truncate text-sm font-bold text-slate-900">
                        {item.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {item.description}
                      </p>
                    </div>

                    <Link
                      to={item.target_route}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      <span>Open</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            {aiTotalPages > 1 && (
              <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                <span>
                  Page {aiPage} of {aiTotalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={aiPage <= 1}
                    onClick={() => {
                      const p = aiPage - 1;
                      setAiPage(p);
                      loadAi({
                        activityType: aiTypeFilter,
                        sortOrder: aiSortOrder,
                        page: p,
                      });
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={aiPage >= aiTotalPages}
                    onClick={() => {
                      const p = aiPage + 1;
                      setAiPage(p);
                      loadAi({
                        activityType: aiTypeFilter,
                        sortOrder: aiSortOrder,
                        page: p,
                      });
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label htmlFor="timeline-category-filter" className="sr-only">
                    Filter Timeline by Category
                  </label>
                  <select
                    id="timeline-category-filter"
                    value={tlCategoryFilter}
                    onChange={(e) => {
                      const cat = e.target.value;
                      setTlCategoryFilter(cat);
                      setTlPage(1);
                      loadTimeline({
                        category: cat,
                        sortOrder: tlSortOrder,
                        page: 1,
                      });
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    {TIMELINE_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="timeline-sort" className="sr-only">
                    Sort Timeline by Timestamp
                  </label>
                  <select
                    id="timeline-sort"
                    value={tlSortOrder}
                    onChange={(e) => {
                      const ord = e.target.value;
                      setTlSortOrder(ord);
                      setTlPage(1);
                      loadTimeline({
                        category: tlCategoryFilter,
                        sortOrder: ord,
                        page: 1,
                      });
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    <option value="desc">Newest First</option>
                    <option value="asc">Oldest First</option>
                  </select>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => loadTimeline()}
                disabled={isLoadingTl}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingTl ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            </div>

            {tlError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                <span>{tlError}</span>
              </div>
            )}

            {isLoadingTl && tlItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
                <span>Loading activity timeline...</span>
              </div>
            ) : tlItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
                <p className="text-sm font-bold text-slate-900">
                  No Timeline Events Yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Events appear chronologically as you upload, rename, edit, convert, organize, or analyze documents.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <ol className="space-y-5 border-l-2 border-slate-200 pl-5">
                  {tlItems.map((evt) => (
                    <li key={evt.id} className="relative">
                      <span className="absolute top-1.5 -left-[27px] h-3 w-3 rounded-full border-2 border-white bg-blue-600" />
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
                              {TIMELINE_LABEL_MAP[evt.category] || evt.category}
                            </span>
                            {evt.status && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 uppercase">
                                {evt.status}
                              </span>
                            )}
                            <span className="text-xs text-slate-400">
                              {formatDateTime(evt.timestamp)}
                            </span>
                          </div>
                          <h3 className="mt-1 text-sm font-bold text-slate-900">
                            {evt.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {evt.description}
                          </p>
                        </div>

                        {evt.target_route && (
                          <Link
                            to={evt.target_route}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <span>View</span>
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {tlTotalPages > 1 && (
              <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                <span>
                  Page {tlPage} of {tlTotalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={tlPage <= 1}
                    onClick={() => {
                      const p = tlPage - 1;
                      setTlPage(p);
                      loadTimeline({
                        category: tlCategoryFilter,
                        sortOrder: tlSortOrder,
                        page: p,
                      });
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={tlPage >= tlTotalPages}
                    onClick={() => {
                      const p = tlPage + 1;
                      setTlPage(p);
                      loadTimeline({
                        category: tlCategoryFilter,
                        sortOrder: tlSortOrder,
                        page: p,
                      });
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
