import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import TranslatePdfPage from "../pages/TranslatePdfPage";
import * as api from "../services/api";

vi.mock("../services/api", async () => {
  const actual = await vi.importActual("../services/api");
  return {
    ...actual,
    setUnauthorizedHandler: vi.fn(),
    getCurrentUser: vi.fn(),
    logoutUser: vi.fn(),
    listDocuments: vi.fn(),
    uploadSinglePdf: vi.fn(),
    uploadMultiplePdfs: vi.fn(),
    getAiChatStatus: vi.fn(),
    getTranslationLanguages: vi.fn(),
    translatePdf: vi.fn(),
    generateTranslatedPdf: vi.fn(),
    downloadDocument: vi.fn(),
    analyzePdfContextually: vi.fn(),
    analyzeCrossLanguageDocuments: vi.fn(),
    getTranslationHistoryPreferences: vi.fn(),
    updateTranslationHistoryPreferences: vi.fn(),
    listTranslationHistory: vi.fn(),
    getTranslationHistoryDetail: vi.fn(),
    deleteTranslationHistoryItem: vi.fn(),
    clearTranslationHistory: vi.fn(),
    getEditingPagePreview: vi.fn(),
  };
});

const DOC_1 = {
  id: "doc-tr-1",
  original_filename: "policy_en.pdf",
  file_size: 180000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-24T10:00:00Z",
  updated_at: "2026-12-24T10:00:00Z",
};

const DOC_2 = {
  id: "doc-tr-2",
  original_filename: "brief_es.pdf",
  file_size: 140000,
  mime_type: "application/pdf",
  page_count: 3,
  created_at: "2026-12-24T11:00:00Z",
  updated_at: "2026-12-24T11:00:00Z",
};

const LANGUAGES_RESPONSE = {
  supported_languages: [
    {
      code: "en",
      english_name: "English",
      native_name: "English",
      script: "Latin",
      script_family: "latin",
      bcp47_tag: "en",
      direction: "ltr",
      rtl: false,
      compact_script: false,
      ocr_code: "eng",
    },
    {
      code: "es",
      english_name: "Spanish",
      native_name: "Español",
      script: "Latin",
      script_family: "latin",
      bcp47_tag: "es",
      direction: "ltr",
      rtl: false,
      compact_script: false,
      ocr_code: "spa",
    },
    {
      code: "ar",
      english_name: "Arabic",
      native_name: "العربية",
      script: "Arabic",
      script_family: "arabic",
      bcp47_tag: "ar",
      direction: "rtl",
      rtl: true,
      compact_script: true,
      ocr_code: "ara",
    },
  ],
  ocr_capabilities: {
    english_builtin: true,
    note: "Built-in English OCR ready; non-English OCR depends on host Tesseract packs.",
  },
};

const TRANSLATION_RESPONSE = {
  document_id: DOC_1.id,
  document_filename: DOC_1.original_filename,
  source_language: {
    detected_primary_language: LANGUAGES_RESPONSE.supported_languages[0],
    detected_languages: [{ language: LANGUAGES_RESPONSE.supported_languages[0], raw_code: "en", confidence: 0.95, confidence_band: "high", script_detected: "Latin" }],
    is_mixed_language: false,
    ambiguous: false,
    detection_method: "ai_confirmed",
    confidence: 0.95,
    confidence_band: "high",
    notes: [],
  },
  target_language: LANGUAGES_RESPONSE.supported_languages[2],
  tone: "legal",
  model_used: "gpt-4o-mini",
  total_document_pages: 4,
  requested_page_numbers: [1, 2],
  translated_page_count: 2,
  pages: [
    {
      page_number: 1,
      extraction_source: "ocr",
      original_text: "Clause 1: Renewable storage obligation.",
      translated_text: "البند ١: التزام تخزين الطاقة المتجددة.",
      source_direction: "ltr",
      target_direction: "rtl",
      contains_rtl: true,
      mixed_direction: true,
      detected_scripts: ["Arabic", "Latin"],
      is_complete: false,
      potentially_incomplete: true,
      uncertain_phrases: [
        {
          page_number: 1,
          source_phrase: "Renewable storage",
          rendered_translation: "تخزين الطاقة المتجددة",
          reason: "OCR edge contrast",
        },
      ],
      untranslated_segments: [],
      warnings: ["OCR page 1 noise notice."],
    },
  ],
  uncertain_phrases: [
    {
      page_number: 1,
      source_phrase: "Renewable storage",
      rendered_translation: "تخزين الطاقة المتجددة",
      reason: "OCR edge contrast",
    },
  ],
  untranslated_segments: [],
  completeness_warnings: [
    "Page 1 relied on OCR extraction; minor recognition noise may appear.",
  ],
  completeness_status: "partial",
  metadata: {
    digital_pages_count: 0,
    ocr_pages_count: 1,
    empty_pages_count: 0,
    batches_processed: 1,
    total_batches: 1,
    max_pages_limit: 20,
    max_batch_input_chars: 7500,
    partial_due_to_budget: false,
    ocr_language_used: "eng",
    glossary_terms_applied: 1,
    prompt_injection_guards_applied: true,
  },
};

function renderWorkspace(initialEntry = "/tools/translate-pdf", initialTab = "translate") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/translate-pdf"
            element={
              <ProtectedRoute>
                <TranslatePdfPage initialTab={initialTab} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tools/contextual-analysis"
            element={
              <ProtectedRoute>
                <TranslatePdfPage initialTab="contextual" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tools/cross-language-analysis"
            element={
              <ProtectedRoute>
                <TranslatePdfPage initialTab="cross_language" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tools/translation-history"
            element={
              <ProtectedRoute>
                <TranslatePdfPage initialTab="history" />
              </ProtectedRoute>
            }
          />
          <Route path="/settings/ai" element={<div>AI Settings Route</div>} />
          <Route path="/login" element={<div>Login Page Route</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 13 Task 9 AI Translation Workspace Frontend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Abishek",
      email: "abi@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [DOC_1, DOC_2], total: 2 });
    api.getAiChatStatus.mockResolvedValue({
      user_key_configured: true,
      ai_configured: true,
    });
    api.getTranslationLanguages.mockResolvedValue(LANGUAGES_RESPONSE);
    api.getTranslationHistoryPreferences.mockResolvedValue({
      history_enabled: true,
      retention_note: "History recording is enabled.",
    });
    api.listTranslationHistory.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 0,
      history_enabled: true,
    });
  });

  it("redirects unauthenticated users and warns when BYOK is unconfigured", async () => {
    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderWorkspace("/tools/translate-pdf");
    expect(await screen.findByText("Login Page Route")).toBeInTheDocument();

    api.getCurrentUser.mockResolvedValue({ id: "user-1", email: "abi@example.com" });
    api.getAiChatStatus.mockResolvedValueOnce({ user_key_configured: false });
    renderWorkspace("/tools/translate-pdf");
    expect(
      await screen.findByText(/OpenAI API key required for new AI operations/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Configure BYOK Key/i })).toHaveAttribute(
      "href",
      "/settings/ai"
    );
  });

  it("supports translation, quality controls, RTL partial viewer, error handling, and custom PDF export", async () => {
    api.translatePdf.mockResolvedValueOnce(TRANSLATION_RESPONSE);
    api.generateTranslatedPdf.mockResolvedValueOnce({
      document: {
        id: "gen-pdf-1",
        original_filename: "policy_en_bilingual_ar.pdf",
      },
      download_url: "/api/v1/documents/gen-pdf-1/download",
    });
    api.downloadDocument.mockResolvedValueOnce(undefined);

    renderWorkspace("/tools/translate-pdf");

    await waitFor(() => {
      expect(screen.getByText("policy_en.pdf")).toBeInTheDocument();
    });

    // Select PDF
    fireEvent.click(screen.getByText("policy_en.pdf"));

    // Explicit same source and target rejected client-side
    fireEvent.change(screen.getByLabelText("Source Language"), {
      target: { value: "es" },
    });
    fireEvent.change(screen.getByLabelText("Target Language"), {
      target: { value: "es" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Translate PDF/i }));
    expect(
      await screen.findByText(/Explicit source and target languages must differ/i)
    ).toBeInTheDocument();

    // Configure Auto-detect -> Arabic (RTL), legal tone, glossary term, custom instructions
    fireEvent.change(screen.getByLabelText("Source Language"), {
      target: { value: "auto" },
    });
    fireEvent.change(screen.getByLabelText("Target Language"), {
      target: { value: "ar" },
    });
    fireEvent.change(screen.getByLabelText(/Page Range/i), {
      target: { value: "1-2" },
    });
    fireEvent.change(screen.getByLabelText(/Translation Tone/i), {
      target: { value: "legal" },
    });

    fireEvent.change(screen.getByLabelText(/Source Term/i), {
      target: { value: "Microgrid" },
    });
    fireEvent.change(screen.getByLabelText(/Target Translation/i), {
      target: { value: "شبكة صغيرة" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/i }));

    fireEvent.change(screen.getByLabelText(/Custom Instructions/i), {
      target: { value: "Maintain formal treaty tone." },
    });

    fireEvent.click(screen.getByRole("button", { name: /Translate PDF/i }));

    await waitFor(() => {
      expect(api.translatePdf).toHaveBeenCalledWith({
        document_id: DOC_1.id,
        source_language: null,
        target_language: "ar",
        page_range: "1-2",
        ocr_language: null,
        tone: "legal",
        glossary: [{ source_term: "Microgrid", target_term: "شبكة صغيرة" }],
        custom_instructions: "Maintain formal treaty tone.",
      });
    });

    // RTL direction and partial OCR warning rendered cleanly
    expect(await screen.findByText("Partial / Warnings")).toBeInTheDocument();
    expect(screen.getByTestId("translated-text-panel")).toHaveAttribute("dir", "rtl");
    expect(screen.getByText(/Page 1 relied on OCR extraction/i)).toBeInTheDocument();

    // Custom translated / bilingual PDF export
    fireEvent.change(screen.getByLabelText(/Layout Format/i), {
      target: { value: "bilingual" },
    });
    fireEvent.change(screen.getByLabelText(/Page Size/i), {
      target: { value: "letter" },
    });
    fireEvent.change(screen.getByLabelText(/Font Size/i), {
      target: { value: "large" },
    });
    fireEvent.change(screen.getByLabelText(/Output Filename/i), {
      target: { value: "policy_en_bilingual_ar.pdf" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate & Download PDF/i }));

    await waitFor(() => {
      expect(api.generateTranslatedPdf).toHaveBeenCalledWith({
        translation: TRANSLATION_RESPONSE,
        output_format: "bilingual",
        page_size: "letter",
        font_size: "large",
        output_filename: "policy_en_bilingual_ar.pdf",
      });
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "gen-pdf-1",
        "policy_en_bilingual_ar.pdf"
      );
    });
    expect(
      await screen.findByText(/Saved to My Documents and downloaded "policy_en_bilingual_ar.pdf"/i)
    ).toBeInTheDocument();

    // Backend API error surfaced cleanly
    api.translatePdf.mockRejectedValueOnce({ message: "Rate limit exceeded." });
    fireEvent.click(screen.getByRole("button", { name: /Translate PDF/i }));
    expect(await screen.findByText("Rate limit exceeded.")).toBeInTheDocument();
  });

  it("runs contextual analysis and cross-language analysis across 2 documents", async () => {
    api.analyzePdfContextually.mockResolvedValueOnce({
      document: {
        document_id: DOC_1.id,
        filename: DOC_1.original_filename,
        total_document_pages: 4,
        analyzed_pages: [1, 2],
        page_start: 1,
        page_end: 2,
        digital_pages_count: 2,
        ocr_pages_count: 0,
        empty_pages_count: 0,
        ocr_language_used: "eng",
      },
      analysis_language: LANGUAGES_RESPONSE.supported_languages[0],
      source_language: { detected_primary_language: LANGUAGES_RESPONSE.supported_languages[0] },
      model_used: "gpt-4o-mini",
      overall_summary: "Contextual overview highlighting solar storage mandates.",
      document_purpose: {
        primary_intent: "Mandate municipal storage investment.",
        secondary_intents: [],
        communication_purpose: "persuasive",
        context_type: "Energy Policy Brief",
        background_context: [
          { statement: "Substation load hit 94%.", basis: "explicit", page_references: [1] },
        ],
      },
      section_relationships: [],
      key_arguments: [],
      conclusions: [],
      main_themes: [
        {
          theme: "Grid Resilience",
          description: "Peak curtailment reduction.",
          subthemes: ["Peak shaving"],
          supporting_evidence: [],
          supporting_quotations: [],
          page_references: [1],
        },
      ],
      secondary_themes: [],
      recurring_topics: [],
      theme_connections: [],
      thematic_progression: "Audit to procurement.",
      tone_and_style: {
        overall_tone: "Formal",
        formality: "formal",
        technical_complexity: "moderate",
        writing_style: "Policy brief",
        communication_purpose: "persuasive",
        intended_audience: {
          description: "Utility commissioners",
          inferred_characteristics: [],
          inference_basis: "Technical bond metrics",
          reasonably_inferable: true,
        },
      },
      assumptions: [],
      evidence_gaps: [{ topic: "Recycling", description: "Lifecycle cost omitted.", page_references: [2] }],
      contradictions: [],
      unanswered_questions: [],
      ambiguous_statements: [],
      rhetorical_signals: [],
      supporting_quotations: [
        {
          quote: "Storage cuts peak curtailment.",
          translated_gloss: null,
          language_code: "en",
          direction: "ltr",
          page_number: 1,
          extraction_source: "digital_text",
        },
      ],
      page_references: [],
      uncertainty_indicators: ["Denominator unspecified."],
      completeness_status: "complete",
      processing_warnings: [],
    });

    api.analyzeCrossLanguageDocuments.mockResolvedValueOnce({
      metadata: {
        analysis_depth: "detailed",
        document_count: 2,
        map_reduce_used: false,
        batches_processed: 1,
        total_batches: 1,
        partial_due_to_budget: false,
      },
      documents: [
        {
          document_id: DOC_1.id,
          filename: DOC_1.original_filename,
          page_start: 1,
          page_end: 4,
          extraction_quality: "high",
          source_language: { detected_primary_language: LANGUAGES_RESPONSE.supported_languages[0] },
          has_rtl: false,
        },
        {
          document_id: DOC_2.id,
          filename: DOC_2.original_filename,
          page_start: 1,
          page_end: 3,
          extraction_quality: "high",
          source_language: LANGUAGES_RESPONSE.supported_languages[1],
          has_rtl: false,
        },
      ],
      analysis_language: LANGUAGES_RESPONSE.supported_languages[0],
      detected_source_languages: [],
      extraction_quality_summary: { overall_quality: "high" },
      model_used: "gpt-4o-mini",
      overall_summary: "Cross-language synthesis comparing English and Spanish energy targets.",
      shared_themes: [
        {
          theme: "Solar Decarbonization",
          description: "Both plans expand solar feeders.",
          citations: [{ document_id: DOC_1.id, filename: DOC_1.original_filename, page_references: [1] }],
        },
      ],
      unique_themes: [],
      similarities: [],
      differences: [],
      agreements: [],
      disagreements: [],
      potential_contradictions: [
        {
          description: "22% vs 18% reduction scope.",
          document_a_id: DOC_1.id,
          document_a_quote: {
            document_id: DOC_1.id,
            filename: DOC_1.original_filename,
            quote: "22% municipal feeder target.",
            direction: "ltr",
            page_number: 1,
          },
          document_b_id: DOC_2.id,
          document_b_quote: {
            document_id: DOC_2.id,
            filename: DOC_2.original_filename,
            quote: "Reducción industrial del 18%.",
            direction: "ltr",
            page_number: 1,
          },
          nature_of_disagreement: "scope_difference",
          is_direct_contradiction: false,
          explanation: "Different sector denominators.",
          confidence: "high",
        },
      ],
      terminology_differences: [],
      missing_information: [],
      document_conclusions: [],
      combined_conclusions: [],
      supporting_quotations: [],
      page_references: [],
      confidence_indicators: [],
      uncertainty_indicators: [],
      completeness_status: "complete",
      processing_warnings: [],
    });

    renderWorkspace("/tools/contextual-analysis");

    await waitFor(() => {
      expect(screen.getByText("policy_en.pdf")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("policy_en.pdf"));
    fireEvent.change(screen.getByLabelText("Analysis Depth"), {
      target: { value: "detailed" },
    });
    fireEvent.change(screen.getByLabelText(/Page Start/i), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText(/Page End/i), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Run Contextual Analysis/i }));

    await waitFor(() => {
      expect(api.analyzePdfContextually).toHaveBeenCalledWith({
        document_id: DOC_1.id,
        analysis_language: "en",
        analysis_depth: "detailed",
        page_start: 1,
        page_end: 2,
        ocr_language: null,
      });
    });
    expect(
      await screen.findByText(/Contextual overview highlighting solar storage mandates/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Main Theme: Grid Resilience/i)).toBeInTheDocument();
    expect(screen.getByText(/Evidence Gap \(Recycling\)/i)).toBeInTheDocument();

    // Switch to Cross-language Analysis tab
    fireEvent.click(screen.getByRole("tab", { name: /Cross-language Analysis/i }));
    await waitFor(() => {
      expect(screen.getByText("brief_es.pdf")).toBeInTheDocument();
    });

    // Button disabled until 2 docs selected
    const crossSubmit = screen.getByRole("button", { name: /Run Cross-language Analysis/i });
    expect(crossSubmit).toBeDisabled();

    fireEvent.click(screen.getByText("policy_en.pdf"));
    expect(crossSubmit).toBeDisabled();

    fireEvent.click(screen.getByText("brief_es.pdf"));
    expect(crossSubmit).toBeEnabled();

    fireEvent.change(screen.getByLabelText(/Comparative Focus Instructions/i), {
      target: { value: "Compare quantitative targets." },
    });
    fireEvent.click(crossSubmit);

    await waitFor(() => {
      expect(api.analyzeCrossLanguageDocuments).toHaveBeenCalledWith({
        document_ids: [DOC_1.id, DOC_2.id],
        analysis_language: "en",
        analysis_depth: "standard",
        ocr_language: null,
        custom_instructions: "Compare quantitative targets.",
      });
    });

    expect(
      await screen.findByText(/Cross-language synthesis comparing English and Spanish energy targets/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Solar Decarbonization")).toBeInTheDocument();
    expect(screen.getByText("scope_difference")).toBeInTheDocument();
  });

  it("supports history listing, filtering, pagination, restoration, preferences, and clearing", async () => {
    const histItem1 = {
      id: "hist-1",
      operation_type: "translation",
      status: "completed",
      document_id: DOC_1.id,
      translated_document_id: null,
      document_ids: [],
      source_filename: "policy_en.pdf",
      source_language: "en",
      target_language: "ar",
      analysis_language: null,
      model_used: "gpt-4o-mini",
      settings: { tone: "legal" },
      has_result: true,
      error_message: null,
      source_document_available: true,
      translated_document_available: false,
      download_url: null,
      created_at: "2026-12-25T02:00:00Z",
      updated_at: "2026-12-25T02:00:00Z",
    };

    api.listTranslationHistory.mockResolvedValue({
      items: [histItem1],
      total: 12,
      page: 1,
      page_size: 10,
      total_pages: 2,
      history_enabled: true,
    });
    api.updateTranslationHistoryPreferences.mockResolvedValueOnce({
      history_enabled: false,
      retention_note:
        "Translation and analysis history recording is currently disabled. Existing saved records remain available until you delete them explicitly.",
    });
    api.getTranslationHistoryDetail.mockResolvedValueOnce({
      ...histItem1,
      availability_warnings: [],
      result: TRANSLATION_RESPONSE,
    });
    api.deleteTranslationHistoryItem.mockResolvedValueOnce({
      deleted_count: 1,
      message: "Deleted",
    });
    api.clearTranslationHistory.mockResolvedValueOnce({
      deleted_count: 11,
      message: "Deleted 11 translation history record(s).",
    });

    renderWorkspace("/tools/translation-history");

    expect(await screen.findByText(/Page 1 of 2 \(12 total\)/i)).toBeInTheDocument();
    expect(screen.getAllByText("policy_en.pdf").length).toBeGreaterThanOrEqual(1);

    // Filter by operation type and sort order
    fireEvent.change(screen.getByLabelText("Operation Type"), {
      target: { value: "translation" },
    });
    fireEvent.change(screen.getByLabelText("Sort Order"), {
      target: { value: "asc" },
    });
    await waitFor(() => {
      expect(api.listTranslationHistory).toHaveBeenCalledWith(
        expect.objectContaining({
          operationType: "translation",
          sortOrder: "asc",
        })
      );
    });

    // Pagination Next
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));
    await waitFor(() => {
      expect(api.listTranslationHistory).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2 })
      );
    });

    // Toggle history recording preference
    fireEvent.click(screen.getByLabelText(/Enable history recording/i));
    await waitFor(() => {
      expect(api.updateTranslationHistoryPreferences).toHaveBeenCalledWith(false);
    });
    expect(
      await screen.findByText(/Existing saved records remain available/i)
    ).toBeInTheDocument();

    // Delete single item
    fireEvent.click(screen.getByLabelText(`Delete history record ${histItem1.id}`));
    await waitFor(() => {
      expect(api.deleteTranslationHistoryItem).toHaveBeenCalledWith(histItem1.id);
    });

    // Clear all confirmation
    fireEvent.click(screen.getByRole("button", { name: /Clear All/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Clear All/i }));
    await waitFor(() => {
      expect(api.clearTranslationHistory).toHaveBeenCalled();
    });

    // Re-mock item to verify restoring switches back to Translate PDF tab without re-calling translatePdf
    api.listTranslationHistory.mockResolvedValue({
      items: [histItem1],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
      history_enabled: false,
    });
    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Restore Result/i }));

    await waitFor(() => {
      expect(api.getTranslationHistoryDetail).toHaveBeenCalledWith(histItem1.id);
      expect(screen.getByTestId("translated-text-panel")).toHaveAttribute("dir", "rtl");
    });
    expect(api.translatePdf).not.toHaveBeenCalled();
  });
});
