import { useState } from "react";
import {
  AlertCircle,
  BookMarked,
  Check,
  Edit3,
  MessageSquareText,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import Button from "./Button";

export const TRANSLATION_TONE_OPTIONS = [
  {
    value: "neutral",
    label: "Neutral (Default)",
    description: "Clear, accurate, natural phrasing matching the original document register.",
  },
  {
    value: "formal",
    label: "Formal",
    description: "Polished standard wording suitable for official or executive documents.",
  },
  {
    value: "technical",
    label: "Technical",
    description: "Precise domain terminology and engineering or scientific conventions.",
  },
  {
    value: "legal",
    label: "Legal",
    description: "Strict contractual precision preserving obligations, modal verbs, and defined terms.",
  },
  {
    value: "simplified",
    label: "Simplified",
    description: "Accessible plain language while translating every point completely.",
  },
];

export const BUILTIN_SAFEGUARDS = [
  "Preserve paragraph breaks & logical RTL/LTR order",
  "Preserve numbers, dates, currencies & identifiers",
  "Preserve URLs and email addresses verbatim",
  "Verify glossary adherence & flag missing translations",
  "Untrusted-document prompt-injection boundary isolation",
];

export const MAX_GLOSSARY_TERMS = 50;
export const MAX_GLOSSARY_TERM_CHARS = 120;
export const MAX_CUSTOM_INSTRUCTIONS_CHARS = 500;

const FORBIDDEN_BOUNDARY_REGEX =
  /<\/?(?:document_page|document_sample|user_glossary|custom_instructions|previous_context_readonly|document_source|map_digest|previous_segment_context|cross_document_digest)\b/i;

function normalizeTerm(raw) {
  return String(raw || "").normalize("NFC").trim();
}

export default function TranslationQualityControls({
  tone = "neutral",
  onToneChange,
  glossary = [],
  onGlossaryChange,
  customInstructions = "",
  onCustomInstructionsChange,
  displayPreferences = {
    showUncertainPhrases: true,
    showUntranslatedSegments: true,
  },
  onDisplayPreferencesChange,
  disabled = false,
  onReset,
}) {
  const [sourceDraft, setSourceDraft] = useState("");
  const [targetDraft, setTargetDraft] = useState("");
  const [glossaryError, setGlossaryError] = useState("");

  const [editingIndex, setEditingIndex] = useState(null);
  const [editSource, setEditSource] = useState("");
  const [editTarget, setEditTarget] = useState("");
  const [editError, setEditError] = useState("");

  const [instructionError, setInstructionError] = useState("");

  const activeToneMeta =
    TRANSLATION_TONE_OPTIONS.find((item) => item.value === tone) ||
    TRANSLATION_TONE_OPTIONS[0];

  function validateGlossaryPair(srcRaw, tgtRaw, ignoreIdx = -1) {
    const src = normalizeTerm(srcRaw);
    const tgt = normalizeTerm(tgtRaw);
    if (!src || !tgt) {
      return { error: "Both source term and target translation are required." };
    }
    if (src.length > MAX_GLOSSARY_TERM_CHARS || tgt.length > MAX_GLOSSARY_TERM_CHARS) {
      return {
        error: `Glossary terms cannot exceed ${MAX_GLOSSARY_TERM_CHARS} characters.`,
      };
    }
    if (FORBIDDEN_BOUNDARY_REGEX.test(src) || FORBIDDEN_BOUNDARY_REGEX.test(tgt)) {
      return {
        error: "Glossary terms cannot contain internal XML delimiter markup.",
      };
    }
    const folded = src.toLocaleLowerCase();
    const duplicate = glossary.some(
      (entry, idx) =>
        idx !== ignoreIdx && entry.source_term.normalize("NFC").toLocaleLowerCase() === folded
    );
    if (duplicate) {
      return {
        error: `Source term "${src}" is already in the glossary.`,
      };
    }
    return { source_term: src, target_term: tgt };
  }

  function handleAddGlossaryTerm() {
    if (disabled) return;
    setGlossaryError("");
    if (glossary.length >= MAX_GLOSSARY_TERMS) {
      setGlossaryError(`Maximum ${MAX_GLOSSARY_TERMS} glossary terms allowed.`);
      return;
    }
    const validated = validateGlossaryPair(sourceDraft, targetDraft);
    if (validated.error) {
      setGlossaryError(validated.error);
      return;
    }
    onGlossaryChange?.([
      ...glossary,
      { source_term: validated.source_term, target_term: validated.target_term },
    ]);
    setSourceDraft("");
    setTargetDraft("");
  }

  function startEditEntry(index) {
    const targetEntry = glossary[index];
    if (!targetEntry) return;
    setEditingIndex(index);
    setEditSource(targetEntry.source_term);
    setEditTarget(targetEntry.target_term);
    setEditError("");
  }

  function saveEditEntry(index) {
    setEditError("");
    const validated = validateGlossaryPair(editSource, editTarget, index);
    if (validated.error) {
      setEditError(validated.error);
      return;
    }
    const next = glossary.map((item, idx) =>
      idx === index
        ? { source_term: validated.source_term, target_term: validated.target_term }
        : item
    );
    onGlossaryChange?.(next);
    setEditingIndex(null);
    setEditSource("");
    setEditTarget("");
  }

  function cancelEditEntry() {
    setEditingIndex(null);
    setEditSource("");
    setEditTarget("");
    setEditError("");
  }

  function handleRemoveEntry(index) {
    if (editingIndex === index) cancelEditEntry();
    onGlossaryChange?.(glossary.filter((_, idx) => idx !== index));
    setGlossaryError("");
  }

  function handleClearGlossary() {
    cancelEditEntry();
    setGlossaryError("");
    onGlossaryChange?.([]);
  }

  function handleInstructionChange(rawValue) {
    if (rawValue.length > MAX_CUSTOM_INSTRUCTIONS_CHARS) {
      setInstructionError(
        `Custom instructions cannot exceed ${MAX_CUSTOM_INSTRUCTIONS_CHARS} characters.`
      );
      onCustomInstructionsChange?.(rawValue.slice(0, MAX_CUSTOM_INSTRUCTIONS_CHARS));
      return;
    }
    if (FORBIDDEN_BOUNDARY_REGEX.test(rawValue)) {
      setInstructionError(
        "Custom instructions cannot contain internal delimiter tags."
      );
    } else {
      setInstructionError("");
    }
    onCustomInstructionsChange?.(rawValue);
  }

  function handleResetAll() {
    setSourceDraft("");
    setTargetDraft("");
    setGlossaryError("");
    cancelEditEntry();
    setInstructionError("");
    if (onReset) {
      onReset();
      return;
    }
    onToneChange?.("neutral");
    onGlossaryChange?.([]);
    onCustomInstructionsChange?.("");
    onDisplayPreferencesChange?.({
      showUncertainPhrases: true,
      showUntranslatedSegments: true,
    });
  }

  const instructionsLength = customInstructions.length;

  return (
    <section
      aria-label="Translation Quality Controls"
      className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-blue-600" aria-hidden="true" />
          <h2 className="text-sm font-bold text-slate-900">
            Translation Quality Controls
          </h2>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={handleResetAll}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset Quality Controls</span>
        </Button>
      </div>

      {/* 1. Tone Selection */}
      <div>
        <label
          htmlFor="translation-tone-select"
          className="block text-sm font-semibold text-slate-800"
        >
          Translation Tone & Register
        </label>
        <select
          id="translation-tone-select"
          aria-label="Translation Tone"
          value={tone}
          disabled={disabled}
          onChange={(event) => onToneChange?.(event.target.value)}
          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
        >
          {TRANSLATION_TONE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-xs text-slate-600">{activeToneMeta.description}</p>
        <p className="mt-1 text-[11px] text-slate-500">
          Target-language orthographic & register rules remain automatically active for each selected language.
        </p>
      </div>

      {/* 2. Glossary Management */}
      <div className="space-y-3 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookMarked className="h-4 w-4 text-violet-600" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-800">
              Terminology Glossary
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              {glossary.length} / {MAX_GLOSSARY_TERMS} terms
            </span>
            {glossary.length > 0 && (
              <button
                type="button"
                disabled={disabled}
                onClick={handleClearGlossary}
                className="text-xs font-semibold text-rose-700 hover:text-rose-800 disabled:opacity-50"
              >
                Clear Glossary
              </button>
            )}
          </div>
        </div>

        <p className="text-xs text-slate-600">
          Enforce consistent domain translations without altering Unicode casing or script.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label htmlFor="glossary-source-input" className="sr-only">
              Source term
            </label>
            <input
              id="glossary-source-input"
              type="text"
              value={sourceDraft}
              disabled={disabled || glossary.length >= MAX_GLOSSARY_TERMS}
              maxLength={MAX_GLOSSARY_TERM_CHARS}
              onChange={(event) => {
                setSourceDraft(event.target.value);
                setGlossaryError("");
              }}
              placeholder="Source term (e.g., NDA)"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          <div className="sm:col-span-5">
            <label htmlFor="glossary-target-input" className="sr-only">
              Target translation
            </label>
            <input
              id="glossary-target-input"
              type="text"
              value={targetDraft}
              disabled={disabled || glossary.length >= MAX_GLOSSARY_TERMS}
              maxLength={MAX_GLOSSARY_TERM_CHARS}
              onChange={(event) => {
                setTargetDraft(event.target.value);
                setGlossaryError("");
              }}
              placeholder="Target translation"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          <div className="sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || glossary.length >= MAX_GLOSSARY_TERMS}
              onClick={handleAddGlossaryTerm}
              className="w-full"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add</span>
            </Button>
          </div>
        </div>

        {glossary.length >= MAX_GLOSSARY_TERMS && (
          <p className="text-xs font-medium text-amber-800">
            Maximum {MAX_GLOSSARY_TERMS} glossary terms reached.
          </p>
        )}

        {glossaryError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{glossaryError}</span>
          </div>
        )}

        {glossary.length > 0 && (
          <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            {glossary.map((entry, idx) => (
              <li
                key={`glossary-item-${idx}-${entry.source_term}`}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {editingIndex === idx ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        aria-label={`Edit source term ${idx + 1}`}
                        value={editSource}
                        maxLength={MAX_GLOSSARY_TERM_CHARS}
                        onChange={(e) => {
                          setEditSource(e.target.value);
                          setEditError("");
                        }}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <input
                        type="text"
                        aria-label={`Edit target term ${idx + 1}`}
                        value={editTarget}
                        maxLength={MAX_GLOSSARY_TERM_CHARS}
                        onChange={(e) => {
                          setEditTarget(e.target.value);
                          setEditError("");
                        }}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    {editError && (
                      <p role="alert" className="text-[11px] font-medium text-rose-700">
                        {editError}
                      </p>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => saveEditEntry(idx)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        onClick={cancelEditEntry}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-900">
                        {entry.source_term}
                      </span>
                      <span className="mx-1.5 text-slate-400">→</span>
                      <span className="font-medium text-blue-700">
                        {entry.target_term}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Edit glossary term ${entry.source_term}`}
                        onClick={() => startEditEntry(idx)}
                        className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Remove glossary term ${entry.source_term}`}
                        onClick={() => handleRemoveEntry(idx)}
                        className="rounded-md p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 3. Custom Translation Instructions */}
      <div className="space-y-1.5 border-t border-slate-100 pt-4">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="custom-translation-instructions"
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"
          >
            <MessageSquareText className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span>Custom Instructions (Optional)</span>
          </label>
          <span
            className={`text-xs font-medium ${
              instructionsLength >= MAX_CUSTOM_INSTRUCTIONS_CHARS
                ? "text-amber-700"
                : "text-slate-500"
            }`}
          >
            {instructionsLength} / {MAX_CUSTOM_INSTRUCTIONS_CHARS} characters
          </span>
        </div>

        <textarea
          id="custom-translation-instructions"
          rows={3}
          disabled={disabled}
          value={customInstructions}
          onChange={(event) => handleInstructionChange(event.target.value)}
          placeholder="Optional style or audience guidance (e.g., use formal third-person wording for board minutes)..."
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:bg-slate-50"
        />

        <p className="text-[11px] text-slate-500">
          Instructions influence style only and cannot override completeness rules, prompt-injection safeguards, or access credentials.
        </p>

        {instructionError && (
          <p role="alert" className="text-xs font-medium text-rose-700">
            {instructionError}
          </p>
        )}
      </div>

      {/* 4. Built-in Safeguards vs Review Display Preferences */}
      <div className="space-y-3 border-t border-slate-100 pt-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-700 uppercase">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>Built-in Quality Safeguards (Always Active)</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Enforced automatically by the translation engine on every request and cannot be disabled:
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {BUILTIN_SAFEGUARDS.map((label) => (
              <li
                key={label}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-medium text-emerald-900"
              >
                <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-xs font-semibold text-slate-800">
            Review Panel Display Preferences
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:gap-5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                disabled={disabled}
                checked={Boolean(displayPreferences?.showUncertainPhrases)}
                onChange={(event) =>
                  onDisplayPreferencesChange?.({
                    ...displayPreferences,
                    showUncertainPhrases: event.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Show uncertain phrase notes</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                disabled={disabled}
                checked={Boolean(displayPreferences?.showUntranslatedSegments)}
                onChange={(event) =>
                  onDisplayPreferencesChange?.({
                    ...displayPreferences,
                    showUntranslatedSegments: event.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Show untranslated / preserved segments</span>
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
