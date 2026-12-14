import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Layers,
  Minimize2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Button from "./Button";

export default function HeroSection() {
  return (
    <section className="relative overflow-hidden border-b border-slate-200 bg-white">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-12 lg:px-8 lg:py-24">
        <div className="lg:col-span-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-violet-200 bg-violet-50 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-violet-700">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Your Complete PDF Toolkit, Powered by AI</span>
          </div>

          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
            Everything You Need to Work with{" "}
            <span className="text-blue-600">PDFs</span>.
          </h1>

          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-600">
            Merge, split, compress, convert, and organize documents in seconds
            with DocuMate AI. Designed with clean workflows today and built for
            intelligent PDF chat, summaries, and analysis ahead.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Button to="/tools" variant="primary" size="lg">
              <span>Explore PDF Tools</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button to="/#ai-features" variant="outline" size="lg">
              <Sparkles
                className="h-4 w-4 text-violet-600"
                aria-hidden="true"
              />
              <span>Explore AI Features</span>
            </Button>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2
                className="h-4 w-4 text-blue-600"
                aria-hidden="true"
              />
              Fast, intuitive workspace
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck
                className="h-4 w-4 text-violet-600"
                aria-hidden="true"
              />
              Client-side file validation
            </span>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-3xl border border-slate-200 bg-slate-50 p-5 shadow-lg sm:p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    Q4_Annual_Report.pdf
                  </p>
                  <p className="text-xs text-slate-500">
                    24 pages • Ready for action
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                PDF
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <Layers className="h-5 w-5 text-blue-600" aria-hidden="true" />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  Merge &amp; Split
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Reorder or extract pages
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <Minimize2
                  className="h-5 w-5 text-violet-600"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  Smart Compress
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Keep crisp typography
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-violet-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  AI Assistant Preview
                </span>
                <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-600">
                  Upcoming
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Summarize multi-page reports, generate structured study notes,
                and ask questions across your documents in one workspace.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
