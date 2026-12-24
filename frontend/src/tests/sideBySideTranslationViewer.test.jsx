import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SideBySideTranslationViewer from "../components/SideBySideTranslationViewer";
import * as api from "../services/api";

vi.mock("../services/api", async () => {
  const actual = await vi.importActual("../services/api");
  return {
    ...actual,
    generateTranslatedPdf: vi.fn(),
    downloadDocument: vi.fn(),
    getEditingPagePreview: vi.fn(),
  };
});

const SAMPLE_TRANSLATION = {
  document_id: "doc-trans-1001",
  document_filename: "service_agreement.pdf",
  source_language: {
    detected_primary_language: {
      code: "en",
      english_name: "English",
      native_name: "English",
      script: "Latin",
      script_family: "latin",
      bcp47_tag: "en",
      direction: "ltr",
      rtl: false,
      compact_script: false,
    },
    detected_languages: [],
    is_mixed_language: false,
    ambiguous: false,
    detection_method: "ai_confirmed",
    confidence: 0.94,
    confidence_band: "high",
    notes: [],
  },
  target_language: {
    code: "ar",
    english_name: "Arabic",
    native_name: "العربية",
    script: "Arabic",
    script_family: "arabic",
    bcp47_tag: "ar",
    direction: "rtl",
    rtl: true,
    compact_script: true,
  },
  tone: "legal",
  model_used: "gpt-4o-mini",
  total_document_pages: 5,
  requested_page_numbers: [2, 4, 5],
  translated_page_count: 2,
  pages: [
    {
      page_number: 2,
      extraction_source: "digital_text",
      original_text: "Clause 2: Payment Terms.\n\nInvoice #INV-42 is due net 30.",
      translated_text: "البند ٢: شروط الدفع.\n\nالفاتورة رقم INV-42 تستحق خلال ٣٠ يوماً.",
      source_direction: "ltr",
      target_direction: "rtl",
      contains_rtl: true,
      mixed_direction: true,
      detected_scripts: ["Arabic", "Latin"],
      is_complete: true,
      potentially_incomplete: false,
      uncertain_phrases: [],
      untranslated_segments: [],
      warnings: [],
    },
    {
      page_number: 4,
      extraction_source: "ocr",
      original_text: "Scanned Notice Page 4: Confidentiality Clause.",
      translated_text: "إشعار ممسوح ضوئياً الصفحة ٤: بند السرية.",
      source_direction: "ltr",
      target_direction: "rtl",
      contains_rtl: true,
      mixed_direction: true,
      detected_scripts: ["Arabic", "Latin"],
      is_complete: false,
      potentially_incomplete: true,
      uncertain_phrases: [
        {
          page_number: 4,
          source_phrase: "Confidentiality Clause",
          rendered_translation: "بند السرية",
          reason: "Standard legal equivalent",
        },
      ],
      untranslated_segments: [],
      warnings: ["Page 4 translated output review recommended."],
    },
    {
      page_number: 5,
      extraction_source: "empty",
      original_text: "",
      translated_text: "",
      source_direction: "ltr",
      target_direction: "rtl",
      contains_rtl: false,
      mixed_direction: false,
      detected_scripts: [],
      is_complete: false,
      potentially_incomplete: false,
      uncertain_phrases: [],
      untranslated_segments: [],
      warnings: [],
    },
  ],
  uncertain_phrases: [
    {
      page_number: 4,
      source_phrase: "Confidentiality Clause",
      rendered_translation: "بند السرية",
      reason: "Standard legal equivalent",
    },
  ],
  untranslated_segments: [
    {
      page_number: 2,
      text: "INV-42",
      reason: "Identifier preserved verbatim",
    },
  ],
  completeness_warnings: ["Page 5 contained no extractable source text."],
  completeness_status: "partial",
  metadata: {
    digital_pages_count: 1,
    ocr_pages_count: 1,
    empty_pages_count: 1,
    batches_processed: 1,
    total_batches: 1,
    max_pages_limit: 20,
    max_batch_input_chars: 7500,
    partial_due_to_budget: false,
    ocr_language_used: "eng",
    glossary_terms_applied: 0,
    prompt_injection_guards_applied: true,
  },
};

describe("Phase 13 Task 4 SideBySideTranslationViewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-preview");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it("renders loading, error, and empty states cleanly", () => {
    const { rerender } = render(
      <SideBySideTranslationViewer translation={null} isLoading />
    );
    expect(screen.getByText(/Translating document pages/i)).toBeInTheDocument();

    rerender(
      <SideBySideTranslationViewer
        translation={null}
        error="OpenAI API key is not configured."
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /OpenAI API key is not configured/i
    );

    rerender(<SideBySideTranslationViewer translation={null} />);
    expect(screen.getByText(/No translation loaded yet/i)).toBeInTheDocument();
  });

  it("displays original and translated pages with independent RTL/LTR attributes, synchronized navigation, keyboard nav, and empty page handling", () => {
    render(<SideBySideTranslationViewer translation={SAMPLE_TRANSLATION} />);

    // Metadata & partial quality info rendered cleanly
    expect(screen.getByText("service_agreement.pdf")).toBeInTheDocument();
    expect(screen.getByText("Partial / Warnings")).toBeInTheDocument();
    expect(
      screen.getByText(/Page 5 contained no extractable source text/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Identifier preserved verbatim/i)
    ).toBeInTheDocument();

    // Original page 2 LTR vs Translated page 2 RTL logical order preserved
    const origPanel = screen.getByTestId("original-text-panel");
    const transPanel = screen.getByTestId("translated-text-panel");
    expect(origPanel).toHaveAttribute("dir", "ltr");
    expect(origPanel).toHaveTextContent(/Clause 2: Payment Terms/i);
    expect(transPanel).toHaveAttribute("dir", "rtl");
    expect(transPanel).toHaveAttribute("lang", "ar");
    expect(transPanel.textContent).toContain("البند ٢: شروط الدفع.");

    // Synchronized Next button advances to Original Page 4 (OCR + page warning)
    const nextBtn = screen.getByRole("button", { name: /Next page/i });
    const prevBtn = screen.getByRole("button", { name: /Previous page/i });
    expect(prevBtn).toBeDisabled();

    fireEvent.click(nextBtn);
    expect(screen.getByText("Original — Page 4")).toBeInTheDocument();
    expect(screen.getByText("Translated — Page 4")).toBeInTheDocument();
    expect(screen.getByText("OCR Text")).toBeInTheDocument();
    expect(
      screen.getByText(/Page 4 translated output review recommended/i)
    ).toBeInTheDocument();

    // Keyboard ArrowRight navigates synchronously to empty Page 5
    const section = screen.getByRole("region", {
      name: /Side-by-Side Translation Workspace/i,
    });
    fireEvent.keyDown(section, { key: "ArrowRight" });
    expect(screen.getByText("Original — Page 5")).toBeInTheDocument();
    expect(
      screen.getByText(/No translated text is available for Original Page 5/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Copy Page$/i })).toBeDisabled();

    // Keyboard ArrowLeft and dropdown jump work symmetrically
    fireEvent.keyDown(section, { key: "ArrowLeft" });
    expect(screen.getByText("Original — Page 4")).toBeInTheDocument();

    fireEvent.change(
      screen.getByLabelText(/Jump to translated page/i),
      { target: { value: "0" } }
    );
    expect(screen.getByText("Original — Page 2")).toBeInTheDocument();
  });

  it("supports copy current page, copy all translated text, mobile tabs, and original PDF preview modal", async () => {
    api.getEditingPagePreview.mockResolvedValue(
      new Blob(["png"], { type: "image/png" })
    );

    render(<SideBySideTranslationViewer translation={SAMPLE_TRANSLATION} />);

    // Copy current page
    fireEvent.click(screen.getByRole("button", { name: /^Copy Page$/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        SAMPLE_TRANSLATION.pages[0].translated_text
      );
    });
    expect(await screen.findByText(/Copied Page/i)).toBeInTheDocument();

    // Copy all translated pages
    fireEvent.click(screen.getByRole("button", { name: /^Copy All$/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(
        expect.stringContaining("--- Original Page 2 ---")
      );
      expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(
        expect.stringContaining("--- Original Page 4 ---")
      );
    });

    // Mobile tab switcher toggles Original vs Translation visibility classes
    const origTab = screen.getByRole("tab", { name: /^Original$/i });
    const transTab = screen.getByRole("tab", { name: /^Translation$/i });
    expect(transTab).toHaveAttribute("aria-selected", "true");
    fireEvent.click(origTab);
    expect(origTab).toHaveAttribute("aria-selected", "true");
    expect(transTab).toHaveAttribute("aria-selected", "false");

    // Inspect Original PDF page launches CitedPagePreviewModal cleanly
    fireEvent.click(screen.getByRole("button", { name: /View PDF Page/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith("doc-trans-1001", {
        pageNumber: 2,
        dpi: 150,
      });
    });
  });

  it("triggers translated-only and bilingual PDF downloads via authenticated endpoints and handles errors", async () => {
    api.generateTranslatedPdf
      .mockResolvedValueOnce({
        document: {
          id: "gen-doc-1",
          original_filename: "service_agreement_translated_ar.pdf",
        },
      })
      .mockResolvedValueOnce({
        document: {
          id: "gen-doc-2",
          original_filename: "service_agreement_bilingual_ar.pdf",
        },
      })
      .mockRejectedValueOnce(new Error("Missing host Arabic font"));

    api.downloadDocument.mockResolvedValue(undefined);

    render(<SideBySideTranslationViewer translation={SAMPLE_TRANSLATION} />);

    // 1. Translated-only PDF
    fireEvent.click(
      screen.getByRole("button", { name: /Download Translated PDF/i })
    );
    await waitFor(() => {
      expect(api.generateTranslatedPdf).toHaveBeenCalledWith({
        translation: SAMPLE_TRANSLATION,
        output_format: "translated_only",
      });
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "gen-doc-1",
        "service_agreement_translated_ar.pdf"
      );
    });
    expect(
      await screen.findByText(/service_agreement_translated_ar\.pdf/i)
    ).toBeInTheDocument();

    // 2. Bilingual PDF
    fireEvent.click(
      screen.getByRole("button", { name: /Download Bilingual PDF/i })
    );
    await waitFor(() => {
      expect(api.generateTranslatedPdf).toHaveBeenCalledWith({
        translation: SAMPLE_TRANSLATION,
        output_format: "bilingual",
      });
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "gen-doc-2",
        "service_agreement_bilingual_ar.pdf"
      );
    });

    // 3. Failure displays accessible role="alert"
    fireEvent.click(
      screen.getByRole("button", { name: /Download Translated PDF/i })
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Missing host Arabic font/i);
  });

  it("exports translation API client functions cleanly", () => {
    expect(typeof api.getTranslationLanguages).toBe("function");
    expect(typeof api.translatePdf).toBe("function");
    expect(typeof api.generateTranslatedPdf).toBe("function");
  });
});
