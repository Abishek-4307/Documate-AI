import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import ToolIcon from "./ToolIcon";

export default function ToolCard({ tool, onSelectUpcoming }) {
  const isViolet = tool.accent === "violet";
  const badgeClasses = isViolet
    ? "bg-violet-50 text-violet-600 group-hover:bg-violet-600 group-hover:text-white"
    : "bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white";

  const cardClasses =
    "group relative flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

  const content = (
    <>
      <div>
        <div className="flex items-start justify-between gap-3">
          <span
            className={`inline-flex h-12 w-12 items-center justify-center rounded-xl transition-colors duration-200 ${badgeClasses}`}
          >
            <ToolIcon name={tool.icon} className="h-6 w-6" />
          </span>
          {!tool.route && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500">
              Preview
            </span>
          )}
        </div>

        <h3 className="mt-4 text-lg font-semibold text-slate-900 group-hover:text-blue-700">
          {tool.name}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          {tool.description}
        </p>
      </div>

      <div className="mt-5 flex items-center gap-1.5 text-sm font-semibold text-blue-600">
        <span>{tool.route ? "Open tool" : "View details"}</span>
        <ArrowRight
          className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-1"
          aria-hidden="true"
        />
      </div>
    </>
  );

  if (tool.route) {
    return (
      <Link to={tool.route} className={cardClasses}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelectUpcoming?.(tool)}
      className={cardClasses}
    >
      {content}
    </button>
  );
}
