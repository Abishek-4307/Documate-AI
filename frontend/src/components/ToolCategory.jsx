import ToolCard from "./ToolCard";

export default function ToolCategory({ category, onSelectUpcoming }) {
  if (!category?.tools?.length) {
    return null;
  }

  return (
    <section aria-labelledby={`category-${category.id}`} className="scroll-mt-24">
      <div className="mb-5 flex flex-col gap-1 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id={`category-${category.id}`}
            className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl"
          >
            {category.name}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{category.description}</p>
        </div>
        <span className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
          {category.tools.length} {category.tools.length === 1 ? "tool" : "tools"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {category.tools.map((tool) => (
          <ToolCard
            key={`${category.id}-${tool.id}`}
            tool={tool}
            onSelectUpcoming={onSelectUpcoming}
          />
        ))}
      </div>
    </section>
  );
}
