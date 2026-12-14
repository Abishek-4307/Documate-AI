import { FileQuestion } from "lucide-react";
import Button from "../components/Button";

export default function NotFoundPage() {
  return (
    <div className="mx-auto flex max-w-xl flex-1 flex-col items-center justify-center px-4 py-20 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-50 text-violet-600">
        <FileQuestion className="h-8 w-8" aria-hidden="true" />
      </div>
      <p className="mt-6 text-sm font-semibold tracking-wider text-blue-600 uppercase">
        404 — Page Not Found
      </p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
        We couldn&apos;t find that page
      </h1>
      <p className="mt-3 text-base text-slate-600">
        The link you followed may have moved or does not exist. Explore our PDF
        tools or return to the homepage.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
        <Button to="/" variant="primary" size="md">
          Go to Homepage
        </Button>
        <Button to="/tools" variant="outline" size="md">
          Browse All Tools
        </Button>
      </div>
    </div>
  );
}
