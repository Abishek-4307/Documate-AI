import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import CompareDocumentsPage from "../pages/CompareDocumentsPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  comparePdfDocuments: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const DOC_A = {
  id: "doc-cmp-a",
  original_filename: "contract_v1.pdf",
  file_size: 210000,
  mime_type: "application/pdf",
  page_count: 3,
  created_at: "2026-12-23T01:00:00Z",
  updated_at: "2026-12-23T01:00:00Z",
};

const DOC_B = {
  id: "doc-cmp-b",
  original_filename: "contract_v2.pdf",
  file_size: 245000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-23T02:00:00Z",
  updated_at: "2026-12-23T02:00:00Z",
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

function renderCompare(initialEntry = "/tools/compare-pdfs") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/compare-pdfs"
            element={
              <ProtectedRoute>
                <CompareDocumentsPage />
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

describe("Phase 12 Task 8 Frontend AI Document Comparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-compare");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Compare Tester",
      email: "compare@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [DOC_A, DOC_B], total: 2 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Compare Documents in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderCompare("/tools");
    const link = await screen.findByRole("link", {
      name: /Compare Documents/i,
    });
    expect(link).toHaveAttribute("href", "/tools/compare-pdfs");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderCompare("/tools/compare-pdfs");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("prevents selecting identical PDFs, compares A vs B, previews pages for both docs, copies, and exports JSON", async () => {
    let resolveCompare;
    api.comparePdfDocuments.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCompare = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValue(
      new Blob(["png"], { type: "image/png" })
    );

    renderCompare("/tools/compare-pdfs");

    const selectorA = await screen.findByLabelText("Document A Selector");
    const selectorB = await screen.findByLabelText("Document B Selector");

    fireEvent.click(
      await within(selectorA).findByRole("button", { name: /contract_v1\.pdf/i })
    );

    // Selecting the exact same doc in B shows guard error and keeps Compare disabled
    fireEvent.click(
      await within(selectorB).findByRole("button", { name: /contract_v1\.pdf/i })
    );
    expect(
      await screen.findByText(/Document A and Document B must be two different PDFs/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Compare Documents$/i })
    ).toBeDisabled();

    // Select distinct Document B
    fireEvent.click(
      within(selectorB).getByRole("button", { name: /contract_v2\.pdf/i })
    );
    const compareBtn = screen.getByRole("button", {
      name: /^Compare Documents$/i,
    });
    expect(compareBtn).not.toBeDisabled();
    fireEvent.click(compareBtn);

    expect(
      await screen.findByText(/Comparing Document A & Document B/i)
    ).toBeInTheDocument();
    expect(api.comparePdfDocuments).toHaveBeenCalledWith(DOC_A.id, DOC_B.id);

    resolveCompare({
      document_a: {
        document_id: DOC_A.id,
        filename: DOC_A.original_filename,
        total_pages: 3,
        digital_pages_count: 3,
        ocr_pages_count: 0,
      },
      document_b: {
        document_id: DOC_B.id,
        filename: DOC_B.original_filename,
        total_pages: 4,
        digital_pages_count: 4,
        ocr_pages_count: 0,
      },
      comparison_summary:
        "Confidentiality terms match; payment value and SLA appendix changed.",
      documents_related: true,
      similarities: ["Shared mutual confidentiality obligation."],
      differences: [
        {
          id: "difference-1",
          category: "FINANCIAL",
          change_type: "MODIFIED",
          title: "Monthly Payment Amount",
          description: "The monthly fee increased in Document B.",
          document_a_value: "₹50,000",
          document_b_value: "₹60,000",
          importance: "HIGH",
          basis: "EVIDENCE",
          document_a_page_references: [2],
          document_b_page_references: [3],
        },
      ],
      added_sections: [
        {
          title: "SLA Credits Clause",
          description: "New service credit table introduced in Document B.",
          page_references: [4],
        },
      ],
      removed_sections: [
        {
          title: "Legacy Waiver",
          description: "Present in Document A only.",
          page_references: [1],
        },
      ],
      important_changes: ["Payment increased from ₹50,000 to ₹60,000."],
      deterministic_diff_highlights: [],
      insufficient_information: false,
      document_a_pages_processed: 3,
      document_b_pages_processed: 4,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    expect(
      await screen.findByText(/Confidentiality terms match/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Related Documents")).toBeInTheDocument();
    expect(screen.getByText("Financial Differences")).toBeInTheDocument();
    expect(screen.getByText("Monthly Payment Amount")).toBeInTheDocument();
    expect(screen.getByText("₹50,000")).toBeInTheDocument();
    expect(screen.getByText("₹60,000")).toBeInTheDocument();
    expect(screen.getByText("HIGH")).toBeInTheDocument();
    expect(screen.getByText("SLA Credits Clause")).toBeInTheDocument();
    expect(screen.getByText("Legacy Waiver")).toBeInTheDocument();

    // Preview page for Document A
    fireEvent.click(screen.getByRole("button", { name: /^Doc A · Page 2$/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(DOC_A.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });

    // Preview page for Document B
    fireEvent.click(screen.getByRole("button", { name: /^Doc B · Page 3$/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(DOC_B.id, {
        pageNumber: 3,
        dpi: 150,
      });
    });

    // Copy readable report
    fireEvent.click(screen.getByRole("button", { name: /Copy Report/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "Monthly Payment Amount"
    );

    // Download JSON
    window.URL.createObjectURL.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.createObjectURL.mock.calls[0][0].type).toContain(
      "application/json"
    );
  });

  it("handles BYOK warning, insufficient information fallback, and API error states", async () => {
    // 1. BYOK missing blocks comparison & links /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderCompare("/tools/compare-pdfs");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for AI Document Comparison/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    expect(
      screen.getByRole("button", { name: /^Compare Documents$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Insufficient information notice
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.comparePdfDocuments.mockResolvedValueOnce({
      document_a: {
        document_id: DOC_A.id,
        filename: DOC_A.original_filename,
        total_pages: 1,
        digital_pages_count: 1,
        ocr_pages_count: 0,
      },
      document_b: {
        document_id: DOC_B.id,
        filename: DOC_B.original_filename,
        total_pages: 1,
        digital_pages_count: 1,
        ocr_pages_count: 0,
      },
      comparison_summary: "Sparse content.",
      documents_related: false,
      similarities: [],
      differences: [],
      added_sections: [],
      removed_sections: [],
      important_changes: [],
      deterministic_diff_highlights: [],
      insufficient_information: true,
      document_a_pages_processed: 1,
      document_b_pages_processed: 1,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    const insuffRender = renderCompare("/tools/compare-pdfs");
    const insuffSelA = await screen.findByLabelText("Document A Selector");
    fireEvent.click(
      await within(insuffSelA).findByRole("button", { name: /contract_v1\.pdf/i })
    );
    fireEvent.click(
      await within(screen.getByLabelText("Document B Selector")).findByRole(
        "button",
        { name: /contract_v2\.pdf/i }
      )
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Compare Documents$/i })
    );
    expect(
      await screen.findByText(/Insufficient reliable content to complete/i)
    ).toBeInTheDocument();
    insuffRender.unmount();

    // 3. API failure displays error message + AI Settings button
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.comparePdfDocuments.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderCompare("/tools/compare-pdfs");
    const errSelA = await screen.findByLabelText("Document A Selector");
    fireEvent.click(
      await within(errSelA).findByRole("button", { name: /contract_v1\.pdf/i })
    );
    fireEvent.click(
      await within(screen.getByLabelText("Document B Selector")).findByRole(
        "button",
        { name: /contract_v2\.pdf/i }
      )
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Compare Documents$/i })
    );
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
