import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Download,
  GitCompareArrows,
  KeyRound,
  Languages,
  Loader2,
} from "lucide-react";
import Button from "../components/Button";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import ContextualAnalysisPanel from "../components/ContextualAnalysisPanel";
import CrossLanguageAnalysisPanel from "../components/CrossLanguageAnalysisPanel";
import DocumentSelector from "../components/DocumentSelector";
import PageHeader from "../components/PageHeader";
import SideBySideTranslationViewer from "../components/SideBySideTranslationViewer";
import TranslationHistoryPanel from "../components/TranslationHistoryPanel";
import TranslationQualityControls from "../components/TranslationQualityControls";
import {
  downloadDocument,
  generateTranslatedPdf,
  getAiChatStatus,
  getTranslationLanguages,
  translatePdf,
} from "../services/api";

const TABS = [
  { id: "translate", label: "Translate PDF", icon: Languages },
  { id: "contextual", label: "Contextual Analysis", icon: BrainCircuit },
  { id: "cross_language", label: "Cross-language Analysis", icon: GitCompareArrows },
  { id: "history", label: "Translation History", icon: Clock },
];

export default function TranslatePdfPage({ initialTab = "translate" }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Language registry & BYOK status
  const [languages, setLanguages] = useState([]);
  const [ocrCapabilities, setOcrCapabilities] = useState(null);
  const [languagesError, setLanguagesError] = useState("");
  const [byokConfigured, setByokConfigured] = useState(true);
  const [aiStatusLoaded, setAiStatusLoaded] = useState(false);

  // Shared single document selection for Translation & Contextual Analysis
  const [selectedDoc, setSelectedDoc] = useState(null);

  // Translation controls state
  const [sourceLanguage, setSourceLanguage] = useState("auto");
  const [targetLanguage, setTargetLanguage] = useState("es");
  const [pageRange, setPageRange] = useState("");
  const [ocrLanguage, setOcrLanguage] = useState("");
  const [tone, setTone] = useState("neutral");
  const [glossary, setGlossary] = useState([]);
  const [customInstructions, setCustomInstructions] = useState("");
  const [displayPrefs, setDisplayPrefs] = useState({
    showUncertainPhrases: true,
    showUntranslatedSegments: true,
  });

  // Translation run & export state
  const [isTranslating, setIsTranslating] = useState(false);
  const [translationError, setTranslationError] = useState("");
  const [translationResult, setTranslationResult] = useState(null);

  const [pdfOutputFormat, setPdfOutputFormat] = useState("translated_only");
  const [pdfPageSize, setPdfPageSize] = useState("a4");
  const [pdfFontSize, setPdfFontSize] = useState("standard");
  const [pdfFilename, setPdfFilename] = useState("");
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [pdfExportStatus, setPdfExportStatus] = useState("");
  const [pdfExportError, setPdfExportError] = useState("");

  // Contextual, cross-language, citation preview & history refresh
  const [contextualResult, setContextualResult] = useState(null);
  const [crossLanguageResult, setCrossLanguageResult] = useState(null);
  const [previewCitation, setPreviewCitation] = useState(null);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadMeta() {
      const [langOutcome, aiOutcome] = await Promise.allSettled([
        getTranslationLanguages(),
        getAiChatStatus(),
      ]);
      if (!active) return;

      if (langOutcome.status === "fulfilled") {
        setLanguages(langOutcome.value?.supported_languages || []);
        setOcrCapabilities(langOutcome.value?.ocr_capabilities || null);
      } else {
        setLanguagesError(
          langOutcome.reason?.message || "Unable to load supported translation languages."
        );
      }

      if (aiOutcome.status === "fulfilled") {
        setByokConfigured(Boolean(aiOutcome.value?.user_key_configured));
      }
      setAiStatusLoaded(true);
    }
    loadMeta();
    return () => {
      active = false;
    };
  }, []);

  function resetQualityControls() {
    setTone("neutral");
    setGlossary([]);
    setCustomInstructions("");
    setDisplayPrefs({
      showUncertainPhrases: true,
      showUntranslatedSegments: true,
    });
  }

  async function handleTranslateSubmit(event) {
    event.preventDefault();
    if (!selectedDoc || isTranslating) return;

    setTranslationError("");
    setPdfExportStatus("");
    setPdfExportError("");

    if (sourceLanguage !== "auto" && sourceLanguage === targetLanguage) {
      setTranslationError(
        "Explicit source and target languages must differ. Choose Auto-detect or another language."
      );
      return;
    }

    setIsTranslating(true);
    try {
      const response = await translatePdf({
        document_id: selectedDoc.id,
        source_language: sourceLanguage === "auto" ? null : sourceLanguage,
        target_language: targetLanguage,
        page_range: pageRange.trim() || null,
        ocr_language: ocrLanguage.trim() || null,
        tone,
        glossary,
        custom_instructions: customInstructions.trim() || null,
      });
      setTranslationResult(response);
      setHistoryRefreshSignal((n) => n + 1);
    } catch (err) {
      setTranslationError(
        err?.message || "Translation failed. Please verify your document and try again."
      );
    } finally {
      setIsTranslating(false);
    }
  }

  async function handleCustomPdfExport(event) {
    event.preventDefault();
    if (!translationResult || isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setPdfExportStatus("");
    setPdfExportError("");
    try {
      const generated = await generateTranslatedPdf({
        translation: translationResult,
        output_format: pdfOutputFormat,
        page_size: pdfPageSize,
        font_size: pdfFontSize,
        output_filename: pdfFilename.trim() || null,
      });
      await downloadDocument(
        generated.document.id,
        generated.document.original_filename
      );
      setPdfExportStatus(
        `Saved to My Documents and downloaded "${generated.document.original_filename}".`
      );
      setHistoryRefreshSignal((n) => n + 1);
    } catch (err) {
      setPdfExportError(
        err?.message || "Unable to generate translated PDF."
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  }

  function handleRestoreFromHistory(detail) {
    if (!detail?.result) return;
    if (detail.operation_type === "translation") {
      setTranslationResult(detail.result);
      setTranslationError("");
      setActiveTab("translate");
    } else if (detail.operation_type === "contextual_analysis") {
      setContextualResult(detail.result);
      setActiveTab("contextual");
    } else if (detail.operation_type === "cross_language_analysis") {
      setCrossLanguageResult(detail.result);
      setActiveTab("cross_language");
    }
  }

  const hasTranslatedText = Boolean(
    translationResult?.pages?.some((p) => p.translated_text && p.translated_text.trim())
  );

  return (
    <div className="min-h-screen bg-slate-50/50 pb-16">
      <PageHeader
        badge="AI Multilingual Workspace"
        title="AI PDF Translation &amp; Analysis"
        description="Translate PDFs across 15 languages, export bilingual Unicode PDFs, inspect themes or cross-document contradictions, and manage saved history."
        backTo="/tools"
        icon={<Languages className="h-6 w-6" />}
      />

      <div className="mx-auto mt-8 max-w-7xl space-y-6 px-4 sm:px-6 lg:px-8">
        {/* BYOK Key Prompt */}
        {aiStatusLoaded && !byokConfigured && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-semibold">OpenAI API key required for new AI operations</p>
                <p className="mt-0.5 text-xs text-amber-800">
                  Configure your personal encrypted BYOK key in AI Settings before translating or analyzing documents. You can still browse saved history below.
                </p>
              </div>
            </div>
            <Link
              to="/settings/ai"
              className="inline-flex items-center rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-800"
            >
              Configure BYOK Key
            </Link>
          </div>
        )}

        {languagesError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{languagesError}</span>
          </div>
        )}

        {/* Workspace Tab Switcher */}
        <nav
          aria-label="Translation Workspace Sections"
          className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-2xs"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all sm:text-sm ${
                  isActive
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Shared Single-Document Selector for Translate & Contextual Tabs */}
        {(activeTab === "translate" || activeTab === "contextual") && (
          <section
            aria-label="Document Selection"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
          >
            <h2 className="text-base font-bold text-slate-900">1. Select or Upload PDF</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Choose an existing PDF from your library or upload a new PDF document.
            </p>
            <div className="mt-4">
              <DocumentSelector
                multiple={false}
                selectedIds={selectedDoc ? [selectedDoc.id] : []}
                onSelectSingle={(doc) => {
                  setSelectedDoc(doc);
                  setTranslationError("");
                }}
              />
            </div>
          </section>
        )}

        {/* TAB 1: TRANSLATE PDF */}
        {activeTab === "translate" && (
          <div className="space-y-6">
            <form
              onSubmit={handleTranslateSubmit}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  2. Languages &amp; Page Options
                </h2>
                {ocrCapabilities && (
                  <span className="text-xs text-slate-500">
                    {ocrCapabilities.note ||
                      "Digital text & English OCR built in; scanned non-English OCR depends on server Tesseract packs."}
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="source-lang-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Source Language
                  </label>
                  <select
                    id="source-lang-select"
                    value={sourceLanguage}
                    onChange={(e) => setSourceLanguage(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="auto">Auto-detect (Recommended)</option>
                    {languages.map((lang) => (
                      <option key={`src-${lang.code}`} value={lang.code}>
                        {lang.english_name} ({lang.native_name})
                        {lang.rtl ? " [RTL]" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="target-lang-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Target Language
                  </label>
                  <select
                    id="target-lang-select"
                    value={targetLanguage}
                    onChange={(e) => setTargetLanguage(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {languages.map((lang) => (
                      <option key={`tgt-${lang.code}`} value={lang.code}>
                        {lang.english_name} ({lang.native_name})
                        {lang.rtl ? " [RTL]" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="translate-page-range"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Page Range (Optional)
                  </label>
                  <input
                    id="translate-page-range"
                    type="text"
                    value={pageRange}
                    onChange={(e) => setPageRange(e.target.value)}
                    placeholder="e.g. 1-5, 8 (max 20)"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="translate-ocr-lang"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    OCR Language Override (Optional)
                  </label>
                  <input
                    id="translate-ocr-lang"
                    type="text"
                    value={ocrLanguage}
                    onChange={(e) => setOcrLanguage(e.target.value)}
                    placeholder="e.g. eng, eng+hin"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-5">
                <TranslationQualityControls
                  tone={tone}
                  onToneChange={setTone}
                  glossary={glossary}
                  onGlossaryChange={setGlossary}
                  customInstructions={customInstructions}
                  onCustomInstructionsChange={setCustomInstructions}
                  displayPreferences={displayPrefs}
                  onDisplayPreferencesChange={setDisplayPrefs}
                  disabled={isTranslating}
                  onReset={resetQualityControls}
                />
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  {selectedDoc
                    ? `Selected: ${selectedDoc.original_filename} (${selectedDoc.page_count} pages)`
                    : "Select a PDF document above to begin translating."}
                </span>
                <Button
                  type="submit"
                  disabled={!selectedDoc || !byokConfigured || isTranslating}
                >
                  {isTranslating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Translating PDF...</span>
                    </>
                  ) : (
                    <>
                      <Languages className="h-4 w-4" aria-hidden="true" />
                      <span>Translate PDF</span>
                    </>
                  )}
                </Button>
              </div>
            </form>

            {/* Side-by-side Translation Viewer */}
            <SideBySideTranslationViewer
              translation={translationResult}
              isLoading={isTranslating}
              error={translationError}
              onInspectOriginalPage={setPreviewCitation}
              showUncertainPhrases={displayPrefs.showUncertainPhrases}
              showUntranslatedSegments={displayPrefs.showUntranslatedSegments}
            />

            {/* Custom Translated / Bilingual PDF Export Card */}
            {hasTranslatedText && (
              <form
                onSubmit={handleCustomPdfExport}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  Export Custom Translated / Bilingual PDF
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Save a formatted Unicode PDF to My Documents and download it immediately.
                </p>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label
                      htmlFor="export-format"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Layout Format
                    </label>
                    <select
                      id="export-format"
                      value={pdfOutputFormat}
                      onChange={(e) => setPdfOutputFormat(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="translated_only">Translated Only</option>
                      <option value="bilingual">Bilingual (Original + Translated)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="export-page-size"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Page Size
                    </label>
                    <select
                      id="export-page-size"
                      value={pdfPageSize}
                      onChange={(e) => setPdfPageSize(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="a4">A4</option>
                      <option value="letter">US Letter</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="export-font-size"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Font Size
                    </label>
                    <select
                      id="export-font-size"
                      value={pdfFontSize}
                      onChange={(e) => setPdfFontSize(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="compact">Compact</option>
                      <option value="standard">Standard</option>
                      <option value="large">Large</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="export-filename"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Output Filename (Optional)
                    </label>
                    <input
                      id="export-filename"
                      type="text"
                      value={pdfFilename}
                      onChange={(e) => setPdfFilename(e.target.value)}
                      placeholder="custom_translated.pdf"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                {pdfExportError && (
                  <div
                    role="alert"
                    className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                    <span>{pdfExportError}</span>
                  </div>
                )}

                {pdfExportStatus && (
                  <div
                    role="status"
                    className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>{pdfExportStatus}</span>
                  </div>
                )}

                <div className="mt-4 flex justify-end">
                  <Button type="submit" disabled={isGeneratingPdf}>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isGeneratingPdf ? "Generating PDF..." : "Generate & Download PDF"}
                    </span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: CONTEXTUAL ANALYSIS */}
        {activeTab === "contextual" && (
          <ContextualAnalysisPanel
            selectedDocument={selectedDoc}
            languages={languages}
            byokConfigured={byokConfigured}
            result={contextualResult}
            onResultChange={setContextualResult}
            onInspectCitation={setPreviewCitation}
            onHistoryUpdated={() => setHistoryRefreshSignal((n) => n + 1)}
          />
        )}

        {/* TAB 3: CROSS-LANGUAGE ANALYSIS */}
        {activeTab === "cross_language" && (
          <CrossLanguageAnalysisPanel
            languages={languages}
            byokConfigured={byokConfigured}
            result={crossLanguageResult}
            onResultChange={setCrossLanguageResult}
            onInspectCitation={setPreviewCitation}
            onHistoryUpdated={() => setHistoryRefreshSignal((n) => n + 1)}
          />
        )}

        {/* TAB 4: TRANSLATION HISTORY */}
        {activeTab === "history" && (
          <TranslationHistoryPanel
            refreshSignal={historyRefreshSignal}
            onRestoreRecord={handleRestoreFromHistory}
          />
        )}
      </div>

      <CitedPagePreviewModal
        citation={previewCitation}
        onClose={() => setPreviewCitation(null)}
      />
    </div>
  );
}
