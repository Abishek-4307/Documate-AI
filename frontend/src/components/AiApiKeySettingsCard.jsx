import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  deleteUserAiConfig,
  getUserAiConfig,
  saveUserAiConfig,
} from "../services/api";
import Button from "./Button";

export default function AiApiKeySettingsCard({ onConfigChanged }) {
  const [configStatus, setConfigStatus] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const data = await getUserAiConfig();
      setConfigStatus(data);
    } catch (err) {
      setError(err?.message || "Unable to load AI key configuration status.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  async function handleSave(event) {
    event.preventDefault();
    if (isSaving) return;

    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setError("Please enter your OpenAI API key.");
      setSuccessMessage("");
      return;
    }
    if (!trimmed.startsWith("sk-") || trimmed.length < 16 || /\s/.test(trimmed)) {
      setError(
        "Enter a valid OpenAI API key starting with 'sk-' and containing no spaces."
      );
      setSuccessMessage("");
      return;
    }

    setIsSaving(true);
    setError("");
    setSuccessMessage("");
    try {
      const updated = await saveUserAiConfig(trimmed);
      setConfigStatus(updated);
      setApiKeyInput("");
      setShowKey(false);
      setConfirmRemove(false);
      setSuccessMessage(
        configStatus?.configured
          ? "Your OpenAI API key has been updated securely."
          : "Your OpenAI API key has been encrypted and saved."
      );
      if (onConfigChanged) {
        onConfigChanged(updated);
      }
    } catch (err) {
      setError(err?.message || "Unable to save your OpenAI API key.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmRemove() {
    if (isRemoving) return;
    setIsRemoving(true);
    setError("");
    setSuccessMessage("");
    try {
      await deleteUserAiConfig();
      const refreshed = await getUserAiConfig();
      setConfigStatus(refreshed);
      setApiKeyInput("");
      setShowKey(false);
      setConfirmRemove(false);
      setSuccessMessage("Your OpenAI API key has been removed from this account.");
      if (onConfigChanged) {
        onConfigChanged(refreshed);
      }
    } catch (err) {
      setError(err?.message || "Unable to remove your OpenAI API key.");
    } finally {
      setIsRemoving(false);
    }
  }

  const isConfigured = Boolean(configStatus?.configured);
  const encryptionReady = configStatus ? Boolean(configStatus.encryption_ready) : true;

  return (
    <section
      aria-labelledby="byok-ai-config-heading"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2
              id="byok-ai-config-heading"
              className="text-lg font-bold text-slate-900"
            >
              OpenAI API Key (BYOK)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Bring your own OpenAI API key for AI PDF Chat indexing and questions.
              Your key is encrypted on the backend and never exposed to browsers or other users.
            </p>
          </div>
        </div>

        {!isLoading && configStatus && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
              isConfigured
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isConfigured
                ? `Configured (${configStatus.masked_key || "****"})`
                : "Not Configured"}
            </span>
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
          <span>Loading your AI key configuration...</span>
        </div>
      ) : (
        <>
          {!encryptionReady && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Server encryption key (<code className="rounded bg-amber-100 px-1">AI_ENCRYPTION_KEY</code>) is not configured yet. Saving or using keys requires an administrator to configure <code className="rounded bg-amber-100 px-1">AI_ENCRYPTION_KEY</code> in <code className="rounded bg-amber-100 px-1">backend/.env</code>.
              </span>
            </div>
          )}

          {configStatus && (
            <div className="mt-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 sm:grid-cols-3">
              <div>
                <p className="font-semibold text-slate-500 uppercase">Provider</p>
                <p className="mt-1 font-medium text-slate-900 uppercase">
                  {configStatus.provider || "openai"}
                </p>
              </div>
              <div>
                <p className="font-semibold text-slate-500 uppercase">Chat Model</p>
                <p className="mt-1 font-mono text-slate-900">
                  {configStatus.llm_model}
                </p>
              </div>
              <div>
                <p className="font-semibold text-slate-500 uppercase">Embedding Model</p>
                <p className="mt-1 font-mono text-slate-900">
                  {configStatus.embedding_model}
                </p>
              </div>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="mt-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <span>{successMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSave} noValidate className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="openai-api-key-input"
                className="block text-sm font-medium text-slate-800"
              >
                {isConfigured ? "Replace OpenAI API Key" : "OpenAI API Key"}
              </label>
              <div className="relative mt-1.5">
                <KeyRound
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="openai-api-key-input"
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  spellCheck="false"
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder="sk-..."
                  disabled={!encryptionReady || isSaving}
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-11 pl-10 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-violet-600 focus:ring-2 focus:ring-violet-600/20 focus:outline-none disabled:bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Your key is cleared from this input after saving and never stored in browser
                storage or cookies.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              {isConfigured ? (
                confirmRemove ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-rose-700">
                      Remove stored API key?
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isRemoving}
                      onClick={handleConfirmRemove}
                      className="border-rose-300 text-rose-700 hover:bg-rose-50"
                    >
                      {isRemoving ? "Removing..." : "Confirm Remove"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isRemoving}
                      onClick={() => setConfirmRemove(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSaving}
                    onClick={() => setConfirmRemove(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                    <span>Remove API Key</span>
                  </Button>
                )
              ) : (
                <div />
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={!encryptionReady || isSaving}
              >
                {isSaving
                  ? "Saving..."
                  : isConfigured
                    ? "Update API Key"
                    : "Save API Key"}
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
