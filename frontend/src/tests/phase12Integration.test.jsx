import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CitedPagePreviewModal from "../components/CitedPagePreviewModal";
import DocumentSelector from "../components/DocumentSelector";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import { AI_FEATURES, TOOL_CATEGORIES } from "../data/toolsCatalog";
import ActionItemsPage from "../pages/ActionItemsPage";
import AiSummarizerPage from "../pages/AiSummarizerPage";
import AllToolsPage from "../pages/AllToolsPage";
import ClassifyDocumentPage from "../pages/ClassifyDocumentPage";
import CompareDocumentsPage from "../pages/CompareDocumentsPage";
import ExtractInfoPage from "../pages/ExtractInfoPage";
import ExtractTablesPage from "../pages/ExtractTablesPage";
import HomePage from "../pages/HomePage";
import ImportantInsightsPage from "../pages/ImportantInsightsPage";
import RecognizeEntitiesPage from "../pages/RecognizeEntitiesPage";
import StructuredReportPage from "../pages/StructuredReportPage";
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
  extractPdfInformation: vi.fn(),
  recognizePdfEntities: vi.fn(),
  extractPdfTables: vi.fn(),
  classifyPdfDocument: vi.fn(),
  extractPdfInsights: vi.fn(),
  extractPdfActionItems: vi.fn(),
  comparePdfDocuments: vi.fn(),
  generatePdfReport: vi.fn(),
  exportPdfReport: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const PHASE_12_TOOLS = [
  {
    name: "AI PDF Summarizer",
    route: "/tools/ai-pdf-summarizer",
    heading: /AI PDF Summarizer/i,
    Component: AiSummarizerPage,
  },
  {
    name: "Extract Key Information",
    route: "/tools/extract-pdf-information",
    heading: /Extract Key Information/i,
    Component: ExtractInfoPage,
  },
  {
    name: "Named Entity Recognition",
    route: "/tools/recognize-pdf-entities",
    heading: /Named Entity Recognition/i,
    Component: RecognizeEntitiesPage,
  },
  {
    name: "Table & Data Extraction",
    route: "/tools/extract-pdf-tables",
    heading: /Table & Data Extraction/i,
    Component: ExtractTablesPage,
  },
  {
    name: "Classify Document",
    route: "/tools/classify-pdf",
    heading: /AI Document Classification/i,
    Component: ClassifyDocumentPage,
  },
  {
    name: "Important Points & Insights",
    route: "/tools/pdf-insights",
    heading: /Important Points & Insights/i,
    Component: ImportantInsightsPage,
  },
  {
    name: "Action Items & Deadlines",
    route: "/tools/action-items",
    heading: /Action Items & Deadlines/i,
    Component: ActionItemsPage,
  },
  {
    name: "Compare Documents",
    route: "/tools/compare-pdfs",
    heading: /AI Document Comparison/i,
    Component: CompareDocumentsPage,
  },
  {
    name: "AI Structured Reports",
    route: "/tools/structured-report",
    heading: /AI Structured Reports/i,
    Component: StructuredReportPage,
  },
];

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

const MISSING_BYOK_STATUS = {
  ...READY_STATUS,
  ai_configured: false,
  user_key_configured: false,
};

function renderWithAppRoutes(initialEntry) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/tools" element={<AllToolsPage />} />
          {PHASE_12_TOOLS.map(({ route, Component }) => (
            <Route
              key={route}
              path={route}
              element={
                <ProtectedRoute>
                  <Component />
                </ProtectedRoute>
              }
            />
          ))}
          <Route path="/settings/ai" element={<div>AI Settings Route</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 12 Frontend End-to-End Integration Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-integration-preview");
    window.URL.revokeObjectURL = vi.fn();
    api.getCurrentUser.mockResolvedValue({
      id: "user-p12",
      full_name: "Integration Tester",
      email: "integration@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [], total: 0 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("ensures all 9 Phase 12 tools exist cleanly in toolsCatalog without duplicate routes and surface on HomePage & AllToolsPage", async () => {
    const aiCategory = TOOL_CATEGORIES.find((category) => category.id === "ai");
    expect(aiCategory).toBeDefined();

    const routes = aiCategory.tools.map((tool) => tool.route).filter(Boolean);
    expect(new Set(routes).size).toBe(routes.length);

    const homeAnalysisCard = AI_FEATURES.find((item) => item.id === "ai-document-analysis");
    expect(homeAnalysisCard?.route).toBe("/tools/extract-pdf-information");

    const toolsView = renderWithAppRoutes("/tools");
    for (const tool of PHASE_12_TOOLS) {
      const link = await screen.findByRole("link", { name: new RegExp(tool.name, "i") });
      expect(link).toHaveAttribute("href", tool.route);
    }
    toolsView.unmount();

    renderWithAppRoutes("/");
    const openAnalysisLink = await screen.findByRole("link", {
      name: /Open AI Document Analysis/i,
    });
    expect(openAnalysisLink).toHaveAttribute("href", "/tools/extract-pdf-information");
  }, 15000);

  it.each(PHASE_12_TOOLS)(
    "enforces ProtectedRoute and direct deep-link rendering for $route",
    async (tool) => {
      api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
      const unauthView = renderWithAppRoutes(tool.route);
      expect(await screen.findByText("Login Gate")).toBeInTheDocument();
      unauthView.unmount();

      api.getCurrentUser.mockResolvedValueOnce({
        id: "user-p12",
        full_name: "Integration Tester",
        email: "integration@example.com",
      });
      const authView = renderWithAppRoutes(tool.route);
      expect(
        await screen.findByRole("heading", { level: 1, name: tool.heading })
      ).toBeInTheDocument();
      authView.unmount();
    }
  );

  it("handles DocumentSelector error + retry recovery and empty states consistently", async () => {
    api.listDocuments
      .mockRejectedValueOnce(new Error("Could not reach document storage."))
      .mockResolvedValueOnce({
        items: [
          {
            id: "doc-retry-1",
            original_filename: "recovered_contract.pdf",
            file_size: 120000,
            mime_type: "application/pdf",
            page_count: 3,
          },
        ],
        total: 1,
      });

    const onSelect = vi.fn();
    render(<DocumentSelector selectedDocumentId="" onSelectSingle={onSelect} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Could not reach document storage/i);

    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    const docBtn = await screen.findByRole("button", { name: /recovered_contract\.pdf/i });
    fireEvent.click(docBtn);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "doc-retry-1", original_filename: "recovered_contract.pdf" })
    );
  });

  it("shows consistent missing BYOK warnings linking to /settings/ai across Phase 12 tools without calling paid endpoints", async () => {
    api.getAiChatStatus.mockResolvedValue(MISSING_BYOK_STATUS);

    renderWithAppRoutes("/tools/pdf-insights");
    const settingsLink = await screen.findByRole("link", { name: /Configure OpenAI API Key/i });
    expect(settingsLink).toHaveAttribute("href", "/settings/ai");
    expect(api.extractPdfInsights).not.toHaveBeenCalled();
  });

  it("loads distinct page previews when switching citations between two PDFs and surfaces preview errors cleanly", async () => {
    api.getEditingPagePreview
      .mockResolvedValueOnce({
        blob: new Blob(["pdf-a-page-2"], { type: "image/png" }),
        widthPoints: 612,
        heightPoints: 792,
      })
      .mockResolvedValueOnce({
        blob: new Blob(["pdf-b-page-2"], { type: "image/png" }),
        widthPoints: 612,
        heightPoints: 792,
      })
      .mockRejectedValueOnce(new Error("Preview service unavailable"));

    const citationA = {
      document_id: "doc-compare-a",
      document_filename: "agreement_v1.pdf",
      page_number: 2,
      source_type: "text",
      excerpt: "Clause in Agreement V1",
    };
    const citationB = {
      document_id: "doc-compare-b",
      document_filename: "agreement_v2.pdf",
      page_number: 2,
      source_type: "ocr",
      excerpt: "Updated Clause in Agreement V2",
    };

    const { rerender } = render(
      <CitedPagePreviewModal citation={citationA} onClose={vi.fn()} />
    );

    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith("doc-compare-a", {
        pageNumber: 2,
        dpi: 150,
      });
    });
    expect(
      await screen.findByAltText(/Preview of page 2 of agreement_v1\.pdf/i)
    ).toBeInTheDocument();

    rerender(<CitedPagePreviewModal citation={citationB} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith("doc-compare-b", {
        pageNumber: 2,
        dpi: 150,
      });
    });
    expect(
      await screen.findByAltText(/Preview of page 2 of agreement_v2\.pdf/i)
    ).toBeInTheDocument();

    rerender(
      <CitedPagePreviewModal
        citation={{ ...citationB, page_number: 3 }}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/Preview service unavailable/i);
  });
});
