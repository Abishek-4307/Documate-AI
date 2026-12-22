import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import ExtractInfoPage from "../pages/ExtractInfoPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  extractPdfInformation: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-ext-301",
  original_filename: "invoice_nov_2026.pdf",
  file_size: 190000,
  mime_type: "application/pdf",
  page_count: 2,
  created_at: "2026-12-22T12:00:00Z",
  updated_at: "2026-12-22T12:00:00Z",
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

function renderExtractor(initialEntry = "/tools/extract-pdf-information") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/extract-pdf-information"
            element={
              <ProtectedRoute>
                <ExtractInfoPage />
              </ProtectedRoute>
            }
          />
          <Route path="/settings/ai" element={<div>AI Settings Page</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 12 Task 2 Frontend Key Information Extraction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-download-or-preview");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Extract Tester",
      email: "ext@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Extract Key Information in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderExtractor("/tools");
    const link = await screen.findByRole("link", {
      name: /Extract Key Information/i,
    });
    expect(link).toHaveAttribute("href", "/tools/extract-pdf-information");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderExtractor("/tools/extract-pdf-information");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("handles extraction loading state, structured cards, page preview, copy text, and JSON download", async () => {
    let resolveExtract;
    api.extractPdfInformation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExtract = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderExtractor("/tools/extract-pdf-information");

    fireEvent.click(
      await screen.findByRole("button", { name: /invoice_nov_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Information$/i })
    );

    expect(
      await screen.findByText(/Extracting Structured Information/i)
    ).toBeInTheDocument();
    expect(api.extractPdfInformation).toHaveBeenCalledWith(SAMPLE_PDF.id);

    resolveExtract({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      document_type: "Invoice",
      extracted_information: {
        document_details: {
          title: "Cloud Services Invoice",
          document_type: "Invoice",
          document_number: "INV-2026-009",
          reference_number: null,
          document_date: "2026-12-01",
          language: "English",
          issuing_organization: "DocuMate Cloud",
        },
        people_and_organizations: [
          {
            name: "DocuMate Cloud",
            category: "company",
            role: "Issuer",
            certainty: "explicit",
            page_numbers: [1],
          },
        ],
        important_dates: [
          {
            label: "Due Date",
            value: "2026-12-31",
            certainty: "explicit",
            page_numbers: [2],
          },
        ],
        financial_information: {
          total_amount: "531.00",
          subtotal: "450.00",
          tax_amount: "81.00",
          discounts: null,
          currency: "USD",
          payment_due: "2026-12-31",
          invoice_number: "INV-2026-009",
          transaction_reference: null,
          additional_items: [],
          certainty: "explicit",
          page_numbers: [1],
        },
        contact_information: {
          emails: ["billing@documate.example.com"],
          phone_numbers: [],
          postal_addresses: [],
          websites: [],
          certainty: "explicit",
          page_numbers: [1],
        },
        other_important_details: [
          {
            category: "Contract Reference",
            label: "MSA ID",
            value: "MSA-402",
            certainty: "explicit",
            page_numbers: [2],
          },
        ],
        inferred_fields: [],
      },
      page_references: [
        { page_number: 2, source_type: "digital_text", note: "Due date and MSA" },
      ],
      insufficient_information: false,
      total_pages: 2,
      digital_pages_count: 2,
      ocr_pages_count: 0,
      chunks_processed: 2,
      map_reduce_used: false,
      model_used: "gpt-4o-mini",
    });

    expect(await screen.findByText("Cloud Services Invoice")).toBeInTheDocument();
    expect(screen.getByText("531.00")).toBeInTheDocument();
    expect(
      screen.getByText("billing@documate.example.com")
    ).toBeInTheDocument();
    expect(screen.getByText("MSA-402")).toBeInTheDocument();

    // Copy readable text
    fireEvent.click(screen.getByRole("button", { name: /Copy Text/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "INV-2026-009"
    );

    // Download JSON
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalled();

    // Page reference preview
    fireEvent.click(screen.getByRole("button", { name: /Page 2/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });
  });

  it("handles missing fields cleanly, shows BYOK warning, and surfaces API errors", async () => {
    // 1. Missing BYOK key disables action & links to /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderExtractor("/tools/extract-pdf-information");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for Key Information Extraction/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", { name: /invoice_nov_2026\.pdf/i })
    );
    expect(
      screen.getByRole("button", { name: /^Extract Information$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Empty extracted payload renders insufficient-info notice without irrelevant cards
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfInformation.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      document_type: null,
      extracted_information: {
        document_details: {},
        people_and_organizations: [],
        important_dates: [],
        financial_information: {},
        contact_information: {},
        other_important_details: [],
        inferred_fields: [],
      },
      page_references: [],
      insufficient_information: true,
      total_pages: 2,
      digital_pages_count: 2,
      ocr_pages_count: 0,
      chunks_processed: 1,
      map_reduce_used: false,
      model_used: "gpt-4o-mini",
    });

    const emptyRender = renderExtractor("/tools/extract-pdf-information");
    fireEvent.click(
      await screen.findByRole("button", { name: /invoice_nov_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Information$/i })
    );
    expect(
      await screen.findByText(/No structured key information fields were found/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("Financial Information")).not.toBeInTheDocument();
    emptyRender.unmount();

    // 3. API error shows error alert and Open AI Settings link on key rejection
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfInformation.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderExtractor("/tools/extract-pdf-information");
    fireEvent.click(
      await screen.findByRole("button", { name: /invoice_nov_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Information$/i })
    );
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open AI Settings/i })).toHaveAttribute(
      "href",
      "/settings/ai"
    );
  });
});
