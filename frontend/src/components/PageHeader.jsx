import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export default function PageHeader({
  badge,
  title,
  description,
  backTo,
  backLabel = "Back to All Tools",
  icon,
}) {
  return (
    <div className="border-b border-slate-200 bg-slate-50/70">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        {backTo && (
          <Link
            to={backTo}
            className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-blue-600"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-3xl">
            {badge && (
              <span className="mb-3 inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold tracking-wide text-blue-700 uppercase">
                {badge}
              </span>
            )}
            <div className="flex items-center gap-3">
              {icon && (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                  {icon}
                </div>
              )}
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
                {title}
              </h1>
            </div>
            {description && (
              <p className="mt-3 text-base leading-relaxed text-slate-600 sm:text-lg">
                {description}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
