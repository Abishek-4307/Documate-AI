import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AiSummarizerPage from "../pages/AiSummarizerPage";
import AllToolsPage from "../pages/AllToolsPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  summarizePdf: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-sum-201",
  original_filename: "annual_report_2026.pdf",
  file_size: 480000,
  mime_type: "application/pdf",
  page_count: 8,
  created_at: "2026-12-22T10:00:00Z",
  updated_at: "2026-12-22T10:00:00Z",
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

function renderSummarizer(initialEntry = "/tools/ai-pdf-summarizer") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/ai-pdf-summarizer"
            element={
              <ProtectedRoute>
                <AiSummarizerPage />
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

describe("Phase 12 Task 1 Frontend AI PDF Summarizer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-summary-page");
    window.URL.revokeObjectURL = vi.fn();

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Summary Tester",
      email: "sum@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires AI PDF Summarizer in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderSummarizer("/tools");
    const link = await screen.findByRole("link", { name: /AI PDF Summarizer/i });
    expect(link).toHaveAttribute("href", "/tools/ai-pdf-summarizer");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderSummarizer("/tools/ai-pdf-summarizer");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("supports document selection, summary length selection, loading state, structured summary rendering, and page preview", async () => {
    let resolveSummary;
    api.summarizePdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderSummarizer("/tools/ai-pdf-summarizer");

    const docBtn = await screen.findByRole("button", {
      name: /annual_report_2026\.pdf/i,
    });
    fireEvent.click(docBtn);

    fireEvent.click(screen.getByRole("radio", { name: /Detailed/i }));
    const generateBtn = screen.getByRole("button", { name: /Generate Summary/i });
    fireEvent.click(generateBtn);

    expect(
      await screen.findByText(/Analyzing & Summarizing PDF/i)
    ).toBeInTheDocument();

    expect(api.summarizePdf).toHaveBeenCalledWith({
      documentId: SAMPLE_PDF.id,
      summaryLength: "detailed",
    });

    resolveSummary({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      summary_length: "detailed",
      summary: "Combined summary.",
      overview: "Annual report analyzing 2026 revenue and strategic growth.",
      executive_summary: "Total revenue reached $2.4M with strong SaaS retention.",
      main_topics: ["Revenue Growth", "Customer Retention"],
      important_points: ["Recurring revenue grew 24% year-over-year."],
      key_findings: ["Enterprise accounts represented 68% of new bookings."],
      important_dates_and_figures: ["FY 2026: $2.4M total revenue"],
      conclusions: ["Expansion focus continues into EMEA markets."],
      page_references: [
        { page_number: 2, source_type: "digital_text", note: "Revenue metrics" },
      ],
      insufficient_information: false,
      total_pages: 8,
      digital_pages_count: 8,
      ocr_pages_count: 0,
      chunks_processed: 10,
      map_reduce_used: true,
      model_used: "gpt-4o-mini",
    });

    expect(
      await screen.findByText(/Annual report analyzing 2026 revenue and strategic growth/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Total revenue reached \$2\.4M with strong SaaS retention/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Revenue Growth")).toBeInTheDocument();
    expect(screen.getByText(/FY 2026: \$2\.4M total revenue/i)).toBeInTheDocument();
    expect(screen.getByText("Multi-Chunk Synthesis")).toBeInTheDocument();

    const pageRefBtn = screen.getByRole("button", { name: /Page 2/i });
    fireEvent.click(pageRefBtn);

    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });
    expect(await screen.findByText(/Page Reference Note/i)).toBeInTheDocument();
  });

  it("shows BYOK configuration warning when key is missing and surfaces API errors cleanly", async () => {
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });

    const missingKeyRender = renderSummarizer("/tools/ai-pdf-summarizer");
    expect(
      await screen.findByText(/Your OpenAI API key is required to use AI PDF Summarizer/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");

    fireEvent.click(
      await screen.findByRole("button", { name: /annual_report_2026\.pdf/i })
    );
    expect(screen.getByRole("button", { name: /Generate Summary/i })).toBeDisabled();
    missingKeyRender.unmount();

    // Error state with API key rejection
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.summarizePdf.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key. Verify or update your key in AI Configuration.")
    );

    renderSummarizer("/tools/ai-pdf-summarizer");
    fireEvent.click(
      await screen.findByRole("button", { name: /annual_report_2026\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /Generate Summary/i }));

    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open AI Settings/i })).toHaveAttribute(
      "href",
      "/settings/ai"
    );
  });
});
