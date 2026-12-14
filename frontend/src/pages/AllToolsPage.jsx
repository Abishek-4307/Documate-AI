import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";
import ToolCategory from "../components/ToolCategory";
import ToolPreviewModal from "../components/ToolPreviewModal";
import { TOOL_CATEGORIES } from "../data/toolsCatalog";

export default function AllToolsPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("all");
  const [selectedUpcomingTool, setSelectedUpcomingTool] = useState(null);

  const filteredCategories = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return TOOL_CATEGORIES.filter(
      (category) => activeCategory === "all" || category.id === activeCategory
    )
      .map((category) => ({
        ...category,
        tools: category.tools.filter(
          (tool) =>
            !query ||
            tool.name.toLowerCase().includes(query) ||
            tool.description.toLowerCase().includes(query)
        ),
      }))
      .filter((category) => category.tools.length > 0);
  }, [searchQuery, activeCategory]);

  function resetFilters() {
    setSearchQuery("");
    setActiveCategory("all");
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Tools Dashboard"
        title="All PDF Tools"
        description="Browse every DocuMate AI utility by category—from merging and compressing documents to conversion, editing, and security."
      />

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        {/* Search & Category Filter Controls */}
        <div className="flex flex-col gap-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search tools by name or task (e.g., merge, compress, Word, protect)..."
              aria-label="Search PDF tools"
              className="w-full rounded-xl border border-slate-300 bg-white py-3 pr-10 pl-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search query"
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter tools by category"
            className="flex flex-wrap gap-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === "all"}
              onClick={() => setActiveCategory("all")}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                activeCategory === "all"
                  ? "bg-blue-600 text-white shadow-xs"
                  : "border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-600"
              }`}
            >
              All Categories
            </button>
            {TOOL_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === category.id}
                onClick={() => setActiveCategory(category.id)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                  activeCategory === category.id
                    ? "bg-blue-600 text-white shadow-xs"
                    : "border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-600"
                }`}
              >
                {category.name}
              </button>
            ))}
          </div>
        </div>

        {/* Categorized Tool Grid */}
        {filteredCategories.length > 0 ? (
          <div className="mt-10 space-y-14">
            {filteredCategories.map((category) => (
              <ToolCategory
                key={category.id}
                category={category}
                onSelectUpcoming={setSelectedUpcomingTool}
              />
            ))}
          </div>
        ) : (
          <div className="mt-12 rounded-2xl border border-slate-200 bg-slate-50 px-6 py-14 text-center">
            <h2 className="text-lg font-semibold text-slate-900">
              No matching PDF tools found
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Try a different keyword or reset the active category filter.
            </p>
            <div className="mt-6">
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Reset Filters
              </Button>
            </div>
          </div>
        )}
      </div>

      <ToolPreviewModal
        tool={selectedUpcomingTool}
        onClose={() => setSelectedUpcomingTool(null)}
      />
    </div>
  );
}
