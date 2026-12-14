import { FileText, Info } from "lucide-react";
import { Link } from "react-router-dom";

export default function AuthForm({
  title,
  subtitle,
  children,
  footer,
  notice,
  onSubmit,
}) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
      <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
        <div className="text-center">
          <Link
            to="/"
            className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs"
            aria-label="DocuMate AI Home"
          >
            <FileText className="h-5 w-5" aria-hidden="true" />
          </Link>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
          )}
        </div>

        {notice && (
          <div
            role="status"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-xs leading-relaxed text-blue-800"
          >
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
              aria-hidden="true"
            />
            <span>{notice}</span>
          </div>
        )}

        <form onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
          {children}
        </form>

        {footer && (
          <div className="mt-6 border-t border-slate-100 pt-5 text-center text-sm text-slate-600">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
