import { FileText } from "lucide-react";
import { Link } from "react-router-dom";

export default function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-slate-200 bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="md:col-span-1">
            <Link
              to="/"
              className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>
              <span>
                DocuMate <span className="text-violet-600">AI</span>
              </span>
            </Link>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Your Complete PDF Toolkit, Powered by AI. Built for fast, reliable
              document workflows.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
              Product
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <Link to="/" className="hover:text-blue-600">
                  Home
                </Link>
              </li>
              <li>
                <Link to="/tools" className="hover:text-blue-600">
                  All PDF Tools
                </Link>
              </li>
              <li>
                <Link to="/upload" className="hover:text-blue-600">
                  Upload PDF
                </Link>
              </li>
              <li>
                <Link to="/documents" className="hover:text-blue-600">
                  My Documents
                </Link>
              </li>
              <li>
                <Link to="/#ai-features" className="hover:text-blue-600">
                  AI Features
                </Link>
              </li>
              <li>
                <Link to="/#pricing" className="hover:text-blue-600">
                  Pricing
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
              Popular Tools
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <Link to="/tools/merge-pdf" className="hover:text-blue-600">
                  Merge PDF
                </Link>
              </li>
              <li>
                <Link to="/tools/split-pdf" className="hover:text-blue-600">
                  Split PDF
                </Link>
              </li>
              <li>
                <Link to="/tools/compress-pdf" className="hover:text-blue-600">
                  Compress PDF
                </Link>
              </li>
              <li>
                <Link to="/tools/pdf-to-word" className="hover:text-blue-600">
                  PDF to Word
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
              Account
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <Link to="/login" className="hover:text-blue-600">
                  Login
                </Link>
              </li>
              <li>
                <Link to="/register" className="hover:text-blue-600">
                  Create Account
                </Link>
              </li>
              <li>
                <Link to="/forgot-password" className="hover:text-blue-600">
                  Reset Password
                </Link>
              </li>
              <li>
                <Link to="/profile" className="hover:text-blue-600">
                  Profile
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-slate-200 pt-6 text-xs text-slate-500 sm:flex-row">
          <p>&copy; {year} DocuMate AI. All rights reserved.</p>
          <p>Your Complete PDF Toolkit, Powered by AI.</p>
        </div>
      </div>
    </footer>
  );
}
