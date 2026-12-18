import { useState } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import OrganizationResultCard from "../components/OrganizationResultCard";
import PageHeader from "../components/PageHeader";
import { protectPdf } from "../services/api";
import { formatFileSize } from "../utils/fileValidation";

const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_BYTES = 127;

const PERMISSION_OPTIONS = [
  {
    key: "allow_printing",
    label: "Allow printing",
    description: "Permit opening and printing pages once unlocked.",
  },
  {
    key: "allow_copying",
    label: "Allow copying text and images",
    description: "Permit selecting and extracting text or graphics.",
  },
  {
    key: "allow_modifying",
    label: "Allow modifying document",
    description: "Permit editing pages or assembling document structure.",
  },
  {
    key: "allow_annotations",
    label: "Allow annotations and forms",
    description: "Permit adding comments or filling interactive form fields.",
  },
];

function getUtf8ByteLength(value) {
  return new TextEncoder().encode(value).length;
}

export default function ProtectPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [userPassword, setUserPassword] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [showUserPassword, setShowUserPassword] = useState(false);
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);
  const [permissions, setPermissions] = useState({
    allow_printing: true,
    allow_copying: true,
    allow_modifying: false,
    allow_annotations: true,
  });
  const [outputFilename, setOutputFilename] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  function handleSelectDoc(doc) {
    setSelectedDoc(doc);
    setError("");
    setResult(null);
  }

  function handleTogglePermission(key) {
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }

  function validateForm() {
    if (!selectedDoc) {
      return "Please select a PDF document first.";
    }
    if (!userPassword || !userPassword.trim()) {
      return "User password is required and cannot be whitespace only.";
    }
    if (userPassword.length < MIN_PASSWORD_LENGTH) {
      return `User password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
    }
    if (getUtf8ByteLength(userPassword) > MAX_PASSWORD_BYTES) {
      return `User password cannot exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes.`;
    }

    if (ownerPassword.length > 0) {
      if (!ownerPassword.trim()) {
        return "Owner password cannot be whitespace only. Leave it blank to omit.";
      }
      if (ownerPassword.length < MIN_PASSWORD_LENGTH) {
        return `Owner password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
      }
      if (getUtf8ByteLength(ownerPassword) > MAX_PASSWORD_BYTES) {
        return `Owner password cannot exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes.`;
      }
      if (ownerPassword === userPassword) {
        return "Owner password must be different from user password.";
      }
    }

    return "";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    setError("");
    setResult(null);

    const payload = {
      document_id: selectedDoc.id,
      user_password: userPassword,
      owner_password: ownerPassword.length > 0 ? ownerPassword : null,
      allow_printing: permissions.allow_printing,
      allow_copying: permissions.allow_copying,
      allow_modifying: permissions.allow_modifying,
      allow_annotations: permissions.allow_annotations,
      output_filename: outputFilename.trim() ? outputFilename.trim() : null,
    };

    try {
      const response = await protectPdf(payload);
      setResult(response);
    } catch (err) {
      setError(err.message || "Unable to encrypt the selected PDF.");
    } finally {
      setUserPassword("");
      setOwnerPassword("");
      setShowUserPassword(false);
      setShowOwnerPassword(false);
      setIsSubmitting(false);
    }
  }

  const resultDoc = result
    ? result.document || {
        id: result.document_id,
        original_filename: result.protected_filename,
        page_count: result.page_count,
        file_size: result.file_size,
      }
    : null;

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Security"
        title="Protect PDF"
        description="Encrypt a PDF with AES-256 password protection and permission controls. Your original document stays intact."
        backTo="/tools"
        icon={<Lock className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <DocumentSelector
          multiple={false}
          selectedIds={selectedDoc ? [selectedDoc.id] : []}
          onSelectSingle={handleSelectDoc}
        />

        {selectedDoc && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Selected PDF: {selectedDoc.original_filename}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedDoc.page_count}{" "}
                  {selectedDoc.page_count === 1 ? "page" : "pages"} •{" "}
                  {formatFileSize(selectedDoc.file_size)}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                AES-256 Encryption
              </span>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs leading-relaxed text-blue-900">
              <p className="font-semibold">Password Security Policy</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>
                  User and optional owner passwords must be {MIN_PASSWORD_LENGTH}–
                  {MAX_PASSWORD_BYTES} UTF-8 bytes and cannot be whitespace only.
                </li>
                <li>
                  If provided, the owner password must differ from the user
                  password so user permission restrictions remain enforced.
                </li>
                <li>
                  Passwords are cleared immediately after processing and are never
                  saved in browser storage.
                </li>
              </ul>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="protect-user-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  User Password <span className="text-rose-600">*</span>
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="protect-user-password"
                    type={showUserPassword ? "text" : "password"}
                    value={userPassword}
                    onChange={(event) => setUserPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder="Enter user password to open PDF"
                    disabled={isSubmitting}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUserPassword((prev) => !prev)}
                    aria-label={
                      showUserPassword
                        ? "Hide user password"
                        : "Show user password"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showUserPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Required to open and view the encrypted PDF.
                </p>
              </div>

              <div>
                <label
                  htmlFor="protect-owner-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Owner Password{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="protect-owner-password"
                    type={showOwnerPassword ? "text" : "password"}
                    value={ownerPassword}
                    onChange={(event) => setOwnerPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder="Optional admin permissions password"
                    disabled={isSubmitting}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOwnerPassword((prev) => !prev)}
                    aria-label={
                      showOwnerPassword
                        ? "Hide owner password"
                        : "Show owner password"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showOwnerPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Leave empty to auto-generate a separate internal owner key when
                  restrictions are enabled.
                </p>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Document Permissions
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Choose what recipients unlocking with the user password are
                permitted to do.
              </p>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {PERMISSION_OPTIONS.map((opt) => (
                  <label
                    key={opt.key}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3.5 transition-colors hover:border-blue-300 hover:bg-slate-50/70"
                  >
                    <input
                      type="checkbox"
                      checked={permissions[opt.key]}
                      onChange={() => handleTogglePermission(opt.key)}
                      disabled={isSubmitting}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-900">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {opt.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <label
                htmlFor="protect-output-filename"
                className="block text-sm font-medium text-slate-700"
              >
                Output Filename{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="protect-output-filename"
                type="text"
                maxLength={255}
                value={outputFilename}
                onChange={(event) => setOutputFilename(event.target.value)}
                placeholder="e.g. contract_protected.pdf"
                disabled={isSubmitting}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <KeyRound className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <span>Saves a new protected PDF; original remains unchanged.</span>
              </div>

              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Encrypting PDF...</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    <span>Protect PDF</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {result && resultDoc && (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {result.message}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Algorithm:{" "}
                    <span className="font-semibold text-slate-900">
                      {result.encryption_algorithm}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(result.permissions || {}).map(
                    ([permKey, allowed]) => (
                      <span
                        key={permKey}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          allowed
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {permKey.replace("allow_", "")}:{" "}
                        {allowed ? "Allowed" : "Restricted"}
                      </span>
                    )
                  )}
                </div>
              </div>
            </div>

            <OrganizationResultCard
              title="Protected PDF Ready"
              documents={[resultDoc]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
