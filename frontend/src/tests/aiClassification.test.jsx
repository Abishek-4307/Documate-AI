import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import ClassifyDocumentPage from "../pages/ClassifyDocumentPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  classifyPdfDocument: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-classify-701",
  original_filename: "acme_services_agreement.pdf",
  file_size: 315000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-22T15:30:00Z",
  updated_at: "2026-12-22T15:30:00Z",
};

const READY_STATUS = {
  ai_configured: true,
  user_key_configured: true,
  encryption_configured: true,
  provider: "openai",
  llm_model: "gpt-4o-mini",
  embedding_model: "text-embedding-3-small",
  embedding_dimensions: 1536,
  vector_storage_backend: "postgresql_json_cosine",
  pgvector_available: false,
  notes: [],
};

function renderClassifier(initialEntry = "/tools/classify-pdf") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/classify-pdf"
            element={
              <ProtectedRoute>
                <ClassifyDocumentPage />
              </ProtectedRoute>
            }
          />
          <Route path="/settings/ai" element={<div>AI Settings Route</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 12 Task 5 Frontend AI Document Classification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-classify");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Classify Tester",
      email: "classify@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Classify Document in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderClassifier("/tools");
    const link = await screen.findByRole("link", {
      name: /Classify Document/i,
    });
    expect(link).toHaveAttribute("href", "/tools/classify-pdf");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderClassifier("/tools/classify-pdf");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("classifies a document, renders category, confidence %, indicators, alternatives, previews pages, copies, and downloads JSON", async () => {
    let resolveClassify;
    api.classifyPdfDocument.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveClassify = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderClassifier("/tools/classify-pdf");

    fireEvent.click(
      await screen.findByRole("button", { name: /acme_services_agreement\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Classify Document$/i })
    );

    expect(
      await screen.findByText(/Analyzing Content & Classifying Document/i)
    ).toBeInTheDocument();
    expect(api.classifyPdfDocument).toHaveBeenCalledWith(SAMPLE_PDF.id);

    resolveClassify({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      primary_category: "FINANCIAL",
      document_type: "Invoice",
      subcategory: "Sales Invoice",
      confidence: 0.94,
      confidence_band: "high",
      is_mixed_document: false,
      alternative_categories: [
        {
          category: "BUSINESS",
          document_type: "Purchase order",
          subcategory: null,
          confidence: 0.34,
          reason: "References buyer purchase order number",
        },
      ],
      classification_reason:
        "The document contains invoice number, itemized charges, tax, and payment information.",
      key_indicators: ["Invoice number", "Total amount", "Payment due date"],
      page_references: [
        {
          page_number: 1,
          source_type: "digital_text",
          note: "Invoice heading and financial details",
        },
      ],
      insufficient_information: false,
      total_pages: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      chunks_processed: 4,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    expect(await screen.findByText("FINANCIAL")).toBeInTheDocument();
    expect(screen.getByText("Invoice")).toBeInTheDocument();
    expect(screen.getByText(/Subcategory: Sales Invoice/i)).toBeInTheDocument();
    expect(screen.getByText("94%")).toBeInTheDocument();
    expect(screen.getByText("Invoice number")).toBeInTheDocument();
    expect(screen.getByText("Purchase order")).toBeInTheDocument();

    // Click page reference to open CitedPagePreviewModal
    fireEvent.click(screen.getByRole("button", { name: /Page 1/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 1,
        dpi: 150,
      });
    });

    // Copy readable report
    fireEvent.click(screen.getByRole("button", { name: /Copy Report/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "Primary Category: Financial Documents (FINANCIAL)"
    );

    // Download JSON
    window.URL.createObjectURL.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.createObjectURL.mock.calls[0][0].type).toContain(
      "application/json"
    );
  });

  it("handles BYOK warning, insufficient information fallback, and API failure cleanly", async () => {
    // 1. BYOK missing disables action and links /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderClassifier("/tools/classify-pdf");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for AI Document Classification/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", { name: /acme_services_agreement\.pdf/i })
    );
    expect(
      screen.getByRole("button", { name: /^Classify Document$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Insufficient information notice
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.classifyPdfDocument.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      primary_category: "OTHER",
      document_type: "Unknown document type",
      subcategory: null,
      confidence: 0.25,
      confidence_band: "low",
      is_mixed_document: false,
      alternative_categories: [],
      classification_reason: "Only vague headers were present.",
      key_indicators: [],
      page_references: [],
      insufficient_information: true,
      total_pages: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      chunks_processed: 1,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    const insuffRender = renderClassifier("/tools/classify-pdf");
    fireEvent.click(
      await screen.findByRole("button", { name: /acme_services_agreement\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Classify Document$/i })
    );
    expect(
      await screen.findByText(/Insufficient evidence for a high-confidence category/i)
    ).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    insuffRender.unmount();

    // 3. API failure displays error banner + Open AI Settings button when API key rejected
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.classifyPdfDocument.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderClassifier("/tools/classify-pdf");
    fireEvent.click(
      await screen.findByRole("button", { name: /acme_services_agreement\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Classify Document$/i })
    );
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
