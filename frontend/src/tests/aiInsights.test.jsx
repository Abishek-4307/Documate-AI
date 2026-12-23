import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import ImportantInsightsPage from "../pages/ImportantInsightsPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  extractPdfInsights: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-insights-801",
  original_filename: "annual_strategy_2026.pdf",
  file_size: 512000,
  mime_type: "application/pdf",
  page_count: 5,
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

function renderInsights(initialEntry = "/tools/pdf-insights") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/pdf-insights"
            element={
              <ProtectedRoute>
                <ImportantInsightsPage />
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

describe("Phase 12 Task 6 Frontend AI Important Points and Insights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-insights");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Insights Tester",
      email: "insights@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Important Points & Insights in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderInsights("/tools");
    const link = await screen.findByRole("link", {
      name: /Important Points & Insights/i,
    });
    expect(link).toHaveAttribute("href", "/tools/pdf-insights");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderInsights("/tools/pdf-insights");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("analyzes a PDF, renders all insight categories, importance badges, page previews, copy, and JSON download", async () => {
    let resolveInsights;
    api.extractPdfInsights.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInsights = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderInsights("/tools/pdf-insights");

    fireEvent.click(
      await screen.findByRole("button", { name: /annual_strategy_2026\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Analyze Document$/i }));

    expect(
      await screen.findByText(/Extracting Important Points & Insights/i)
    ).toBeInTheDocument();
    expect(api.extractPdfInsights).toHaveBeenCalledWith(SAMPLE_PDF.id);

    resolveInsights({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      overall_insight:
        "Strong annual margin expansion paired with single-region supply dependency.",
      key_takeaways: [
        {
          title: "Margin Expansion Achieved",
          description: "Operating margin climbed by 4.5 percentage points.",
          importance: "high",
          basis: "evidence",
          page_references: [1],
        },
      ],
      critical_observations: [
        {
          title: "Seasonal Demand Spike",
          description: "Q4 order volume accounted for 40% of total shipments.",
          importance: "medium",
          basis: "interpretation",
          page_references: [3],
        },
      ],
      risks_and_concerns: [
        {
          title: "Supplier Concentration Risk",
          description: "Reliance on one logistics partner raises bottleneck exposure.",
          importance: "high",
          basis: "evidence",
          page_references: [4],
        },
      ],
      strengths: [
        {
          title: "Recurring Contract Base",
          description: "94% multi-year enterprise contract renewals.",
          importance: "high",
          basis: "evidence",
          page_references: [2],
        },
      ],
      weaknesses: [
        {
          title: "Manual Onboarding Lag",
          description: "Average onboarding time remains 21 days.",
          importance: "low",
          basis: "evidence",
          page_references: [5],
        },
      ],
      opportunities: [
        {
          title: "APAC Distribution Rollout",
          description: "Partner hubs could cut regional freight fees.",
          importance: "medium",
          basis: "interpretation",
          page_references: [5],
        },
      ],
      important_figures: [
        {
          label: "Operating Margin Gain",
          value: "+4.5%",
          context: "Year-over-year improvement reported in Q4 review",
          importance: "high",
          page_references: [1],
        },
      ],
      insufficient_information: false,
      total_pages: 5,
      digital_pages_count: 5,
      ocr_pages_count: 0,
      chunks_processed: 5,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    expect(
      await screen.findByText(/Strong annual margin expansion paired/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Margin Expansion Achieved")).toBeInTheDocument();
    expect(screen.getByText("Critical Observations")).toBeInTheDocument();
    expect(screen.getByText("Risks & Concerns")).toBeInTheDocument();
    expect(screen.getByText("Strengths")).toBeInTheDocument();
    expect(screen.getByText("Weaknesses")).toBeInTheDocument();
    expect(screen.getByText("Opportunities")).toBeInTheDocument();
    expect(screen.getByText("Important Numbers & Figures")).toBeInTheDocument();
    expect(screen.getByText("+4.5%")).toBeInTheDocument();
    expect(screen.getAllByText(/high importance/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/medium importance/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/low importance/i).length).toBeGreaterThan(0);

    // Click Page 3 button to preview modal
    fireEvent.click(screen.getByRole("button", { name: /^Page 3$/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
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
      "Margin Expansion Achieved"
    );

    // Download JSON
    window.URL.createObjectURL.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.createObjectURL.mock.calls[0][0].type).toContain(
      "application/json"
    );
  });

  it("handles BYOK warning, empty insights, and API errors cleanly", async () => {
    // 1. BYOK missing blocks action & links /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderInsights("/tools/pdf-insights");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for AI Important Points & Insights/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", { name: /annual_strategy_2026\.pdf/i })
    );
    expect(
      screen.getByRole("button", { name: /^Analyze Document$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Empty / insufficient findings notice
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfInsights.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      overall_insight: "No significant actionable insights were identified.",
      key_takeaways: [],
      critical_observations: [],
      risks_and_concerns: [],
      strengths: [],
      weaknesses: [],
      opportunities: [],
      important_figures: [],
      insufficient_information: true,
      total_pages: 5,
      digital_pages_count: 5,
      ocr_pages_count: 0,
      chunks_processed: 1,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    const emptyRender = renderInsights("/tools/pdf-insights");
    fireEvent.click(
      await screen.findByRole("button", { name: /annual_strategy_2026\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Analyze Document$/i }));
    expect(
      await screen.findByText(/Limited or insufficient actionable content detected/i)
    ).toBeInTheDocument();
    emptyRender.unmount();

    // 3. API failure displays error message + AI Settings button
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfInsights.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderInsights("/tools/pdf-insights");
    fireEvent.click(
      await screen.findByRole("button", { name: /annual_strategy_2026\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Analyze Document$/i }));
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
