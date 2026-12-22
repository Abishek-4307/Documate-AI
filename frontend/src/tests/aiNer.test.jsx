import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import RecognizeEntitiesPage from "../pages/RecognizeEntitiesPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  recognizePdfEntities: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-ner-401",
  original_filename: "msa_contract_2026.pdf",
  file_size: 275000,
  mime_type: "application/pdf",
  page_count: 3,
  created_at: "2026-12-22T14:00:00Z",
  updated_at: "2026-12-22T14:00:00Z",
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

function renderNer(initialEntry = "/tools/recognize-pdf-entities") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/recognize-pdf-entities"
            element={
              <ProtectedRoute>
                <RecognizeEntitiesPage />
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

describe("Phase 12 Task 3 Frontend Named Entity Recognition", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-ner");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "NER Tester",
      email: "ner@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Named Entity Recognition in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderNer("/tools");
    const link = await screen.findByRole("link", {
      name: /Named Entity Recognition/i,
    });
    expect(link).toHaveAttribute("href", "/tools/recognize-pdf-entities");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderNer("/tools/recognize-pdf-entities");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("recognizes entities, renders grouped categories, counts, page preview, copy, and JSON download", async () => {
    let resolveNer;
    api.recognizePdfEntities.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNer = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderNer("/tools/recognize-pdf-entities");

    fireEvent.click(
      await screen.findByRole("button", { name: /msa_contract_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Recognize Entities$/i })
    );

    expect(
      await screen.findByText(/Recognizing & Categorizing Entities/i)
    ).toBeInTheDocument();
    expect(api.recognizePdfEntities).toHaveBeenCalledWith(SAMPLE_PDF.id);

    resolveNer({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      entities: [
        {
          entity_text: "Dr. Kavya Rao",
          entity_type: "PERSON",
          normalized_value: "Kavya Rao",
          context: "Signed by Dr. Kavya Rao",
          page_numbers: [1],
          certainty: "explicit",
          extraction_source: "digital_text",
        },
        {
          entity_text: "DocuMate Labs Ltd",
          entity_type: "ORGANIZATION",
          normalized_value: "DocuMate Labs Ltd",
          context: "Issued by DocuMate Labs Ltd",
          page_numbers: [1, 3],
          certainty: "explicit",
          extraction_source: "digital_text",
        },
      ],
      entity_counts: {
        PERSON: 1,
        ORGANIZATION: 1,
        LOCATION: 0,
        DATE_TIME: 0,
        FINANCIAL: 0,
        CONTACT: 0,
        IDENTIFIER: 0,
        OTHER: 0,
      },
      total_entities: 2,
      total_pages: 3,
      digital_pages_count: 3,
      ocr_pages_count: 0,
      chunks_processed: 3,
      map_reduce_used: false,
      insufficient_information: false,
      model_used: "gpt-4o-mini",
    });

    expect(await screen.findByText("2 Entities Found")).toBeInTheDocument();
    expect(screen.getByText("Dr. Kavya Rao")).toBeInTheDocument();
    expect(screen.getByText("Kavya Rao")).toBeInTheDocument();
    expect(screen.getByText("DocuMate Labs Ltd")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Person \(1\)/i })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Organization \(1\)/i })
    ).toBeInTheDocument();

    // Filter category tab
    fireEvent.click(screen.getByRole("tab", { name: /Person \(1\)/i }));
    expect(screen.getByText("Dr. Kavya Rao")).toBeInTheDocument();
    expect(screen.queryByText("DocuMate Labs Ltd")).not.toBeInTheDocument();

    // Reset filter and open page preview modal
    fireEvent.click(screen.getByRole("tab", { name: /All \(2\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /Page 3/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 3,
        dpi: 150,
      });
    });

    // Copy readable entities
    fireEvent.click(screen.getByRole("button", { name: /Copy Entities/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "DocuMate Labs Ltd"
    );

    // Download JSON
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalled();
  });

  it("handles empty results, BYOK missing warning, and API failure cleanly", async () => {
    // 1. BYOK missing blocks action & links to /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderNer("/tools/recognize-pdf-entities");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for Named Entity Recognition/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", { name: /msa_contract_2026\.pdf/i })
    );
    expect(
      screen.getByRole("button", { name: /^Recognize Entities$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Empty entity results
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.recognizePdfEntities.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      entities: [],
      entity_counts: {
        PERSON: 0,
        ORGANIZATION: 0,
        LOCATION: 0,
        DATE_TIME: 0,
        FINANCIAL: 0,
        CONTACT: 0,
        IDENTIFIER: 0,
        OTHER: 0,
      },
      total_entities: 0,
      total_pages: 3,
      digital_pages_count: 3,
      ocr_pages_count: 0,
      chunks_processed: 1,
      map_reduce_used: false,
      insufficient_information: false,
      model_used: "gpt-4o-mini",
    });

    const emptyRender = renderNer("/tools/recognize-pdf-entities");
    fireEvent.click(
      await screen.findByRole("button", { name: /msa_contract_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Recognize Entities$/i })
    );
    expect(
      await screen.findByText(/No named entities were detected in this PDF/i)
    ).toBeInTheDocument();
    emptyRender.unmount();

    // 3. API failure shows error and AI Settings button on rejected key
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.recognizePdfEntities.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderNer("/tools/recognize-pdf-entities");
    fireEvent.click(
      await screen.findByRole("button", { name: /msa_contract_2026\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Recognize Entities$/i })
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
