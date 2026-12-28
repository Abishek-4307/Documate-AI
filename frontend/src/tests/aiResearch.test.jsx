import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AiResearchPage from "../pages/AiResearchPage";
import AllToolsPage from "../pages/AllToolsPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  downloadDocument: vi.fn(),
  getAiChatStatus: vi.fn(),
  getEditingPagePreview: vi.fn(),
  createResearchSession: vi.fn(),
  listResearchSessions: vi.fn(),
  getResearchSession: vi.fn(),
  updateResearchSession: vi.fn(),
  deleteResearchSession: vi.fn(),
  attachResearchDocuments: vi.fn(),
  detachResearchDocument: vi.fn(),
  listResearchMessages: vi.fn(),
  askResearchQuestion: vi.fn(),
  generateResearchReport: vi.fn(),
  listResearchReports: vi.fn(),
}));

const DOC_A = {
  id: "doc-res-1",
  original_filename: "q4_financials.pdf",
  file_size: 245760,
  mime_type: "application/pdf",
  page_count: 8,
  created_at: "2026-12-27T08:00:00Z",
};

const DOC_B = {
  id: "doc-res-2",
  original_filename: "vendor_risk_audit.pdf",
  file_size: 384000,
  mime_type: "application/pdf",
  page_count: 12,
  created_at: "2026-12-27T08:05:00Z",
};

const DOC_C = {
  id: "doc-res-3",
  original_filename: "board_strategy_notes.pdf",
  file_size: 164000,
  mime_type: "application/pdf",
  page_count: 5,
  created_at: "2026-12-27T08:10:00Z",
};

const SESSION_1_SUMMARY = {
  id: "sess-1",
  title: "Q4 Financial & Risk Review",
  status: "active",
  document_count: 2,
  ready_document_count: 2,
  message_count: 2,
  created_at: "2026-12-27T09:00:00Z",
  updated_at: "2026-12-27T09:10:00Z",
  last_activity_at: "2026-12-27T09:10:00Z",
};

const SESSION_1_DETAIL = {
  session: SESSION_1_SUMMARY,
  documents: [
    {
      document_id: DOC_A.id,
      original_filename: DOC_A.original_filename,
      page_count: DOC_A.page_count,
      file_size: DOC_A.file_size,
      index_status: "ready",
      chunk_count: 14,
      needs_reindex: false,
      added_at: "2026-12-27T09:00:00Z",
    },
    {
      document_id: DOC_B.id,
      original_filename: DOC_B.original_filename,
      page_count: DOC_B.page_count,
      file_size: DOC_B.file_size,
      index_status: "ready",
      chunk_count: 18,
      needs_reindex: false,
      added_at: "2026-12-27T09:00:00Z",
    },
  ],
  warnings: [],
};

function renderWithRouter(initialEntry = "/tools/ai-research") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/ai-research"
            element={
              <ProtectedRoute>
                <AiResearchPage />
              </ProtectedRoute>
            }
          />
          <Route path="/settings/ai" element={<div>AI Settings View</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 14 Task 6: Research & Document Generator Frontend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-preview-url");
    window.URL.revokeObjectURL = vi.fn();

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Research User",
      email: "researcher@example.com",
    });
    api.getAiChatStatus.mockResolvedValue({
      ai_configured: true,
      user_key_configured: true,
      encryption_configured: true,
      provider: "openai",
    });
    api.listDocuments.mockResolvedValue({
      items: [DOC_A, DOC_B, DOC_C],
      total: 3,
    });
    api.listResearchSessions.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 15,
      total_pages: 0,
    });
    api.listResearchMessages.mockResolvedValue({
      session_id: "sess-1",
      items: [],
      total: 0,
      page: 1,
      page_size: 20,
      total_pages: 0,
      availability_warnings: [],
    });
    api.listResearchReports.mockResolvedValue({
      session_id: "sess-1",
      items: [],
      total: 0,
      page: 1,
      page_size: 20,
      total_pages: 0,
      availability_warnings: [],
    });
  });

  it("wires Multi-Doc Research in AllToolsPage and protects /tools/ai-research for unauthenticated users", async () => {
    const toolsView = renderWithRouter("/tools");
    const toolLink = await screen.findByRole("link", {
      name: /Multi-Doc Research & Reports/i,
    });
    expect(toolLink).toHaveAttribute("href", "/tools/ai-research");
    toolsView.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderWithRouter("/tools/ai-research");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("validates 2-10 document selection, prevents duplicates, allows removing before submit, and creates a research session", async () => {
    api.createResearchSession.mockResolvedValue(SESSION_1_DETAIL);
    api.getResearchSession.mockResolvedValue(SESSION_1_DETAIL);

    renderWithRouter();

    expect(
      await screen.findByText("Start a Multi-Document Research Session")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New Research Session/i }));

    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("q4_financials.pdf")
    ).toBeInTheDocument();

    // Selecting fewer than 2 documents triggers clear validation message
    fireEvent.click(within(dialog).getByRole("button", { name: /q4_financials\.pdf/i }));
    expect(within(dialog).getByText("Selected PDFs (1 / 10)")).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Create Research Session \(1\)/i })
    );
    expect(
      within(dialog).getByText(/Select at least 2 distinct PDF documents/i)
    ).toBeInTheDocument();

    // Add second and third, then remove the third before submitting
    fireEvent.click(within(dialog).getByRole("button", { name: /vendor_risk_audit\.pdf/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: /board_strategy_notes\.pdf/i }));
    expect(within(dialog).getByText("Selected PDFs (3 / 10)")).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Remove board_strategy_notes\.pdf/i })
    );
    expect(within(dialog).getByText("Selected PDFs (2 / 10)")).toBeInTheDocument();

    fireEvent.change(
      within(dialog).getByLabelText(/Session Title/i),
      { target: { value: "Q4 Financial & Risk Review" } }
    );

    api.listResearchSessions.mockResolvedValueOnce({
      items: [SESSION_1_SUMMARY],
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Create Research Session \(2\)/i })
    );

    await waitFor(() => {
      expect(api.createResearchSession).toHaveBeenCalledWith({
        title: "Q4 Financial & Risk Review",
        document_ids: [DOC_A.id, DOC_B.id],
      });
    });

    expect(await screen.findByText("Attached Session PDFs (2 / 10)")).toBeInTheDocument();
  });

  it("supports standard and deep reasoning modes, Shift+Enter vs Enter, error input preservation, and interactive/unavailable citations", async () => {
    api.listResearchSessions.mockResolvedValue({
      items: [SESSION_1_SUMMARY],
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });
    api.getResearchSession.mockResolvedValue(SESSION_1_DETAIL);
    api.getEditingPagePreview.mockResolvedValue(new Blob(["png"], { type: "image/png" }));

    renderWithRouter();

    expect(await screen.findByText("Attached Session PDFs (2 / 10)")).toBeInTheDocument();

    const textarea = screen.getByLabelText(/Ask a cross-document research question/i);
    const sendBtn = screen.getByRole("button", { name: /Ask Research AI/i });
    expect(sendBtn).toBeDisabled();

    // Shift+Enter inserts newline without submitting
    fireEvent.change(textarea, { target: { value: "Line 1" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(api.askResearchQuestion).not.toHaveBeenCalled();

    // Switch to Deep Research mode and verify description updates
    fireEvent.click(screen.getByRole("radio", { name: /Deep Research/i }));
    expect(
      screen.getByText(/Decomposes multi-part questions, runs iterative multi-hop/i)
    ).toBeInTheDocument();

    // API failure preserves typed text
    api.askResearchQuestion.mockRejectedValueOnce({
      status: 500,
      message: "Temporary reasoning failure.",
    });
    fireEvent.change(textarea, {
      target: { value: "Compare revenue growth against vendor risks." },
    });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

    expect(await screen.findByText("Temporary reasoning failure.")).toBeInTheDocument();
    expect(textarea).toHaveValue("Compare revenue growth against vendor risks.");

    // Successful deep reasoning turn renders AI answer, user-safe metadata, and clickable/unavailable citations
    api.askResearchQuestion.mockResolvedValueOnce({
      session: SESSION_1_DETAIL,
      warnings: [],
      user_message: {
        id: "msg-u1",
        session_id: "sess-1",
        role: "user",
        content: "Compare revenue growth against vendor risks.",
        citations: [],
        created_at: "2026-12-27T09:15:00Z",
      },
      assistant_message: {
        id: "msg-a1",
        session_id: "sess-1",
        role: "assistant",
        content: "## Consolidated Findings\nQ4 revenue rose **18%** while secondary supplier risk increased.",
        model_used: "gpt-4o-mini",
        insufficient_evidence: false,
        created_at: "2026-12-27T09:15:04Z",
        response_metadata: {
          reasoning_mode: "deep",
          steps_executed: 3,
          documents_examined: 2,
          chunks_evaluated: 8,
          evidence_coverage_status: "sufficient",
          step_plan_summary: [
            {
              step_id: "s1",
              category: "fact_extraction",
              purpose: "Extract Q4 financial metrics",
              status: "completed",
              chunks_retrieved: 4,
            },
          ],
          contradictions: [],
          missing_information: [],
        },
        citations: [
          {
            document_id: DOC_A.id,
            document_filename: DOC_A.original_filename,
            page_number: 3,
            page_end: 3,
            chunk_index: 2,
            content_hash: "hash1",
            source_type: "digital_text",
            score: 0.91,
            excerpt: "Revenue rose 18% YoY in Q4 across enterprise accounts.",
            document_available: true,
            attached_to_session: true,
            preview_available: true,
          },
          {
            document_id: "deleted-doc-id",
            document_filename: "removed_memo.pdf",
            page_number: 1,
            page_end: 1,
            chunk_index: 0,
            content_hash: "hash2",
            source_type: "ocr",
            score: 0.72,
            excerpt: null,
            document_available: false,
            attached_to_session: false,
            preview_available: false,
          },
        ],
      },
    });

    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(api.askResearchQuestion).toHaveBeenLastCalledWith("sess-1", {
        question: "Compare revenue growth against vendor risks.",
        top_k: 10,
        ocr_language: "eng",
        reasoning_mode: "deep",
      });
    });

    expect(await screen.findByText("Consolidated Findings")).toBeInTheDocument();
    expect(screen.getByText("Coverage: sufficient")).toBeInTheDocument();

    // Expand deep step telemetry safely
    fireEvent.click(screen.getByRole("button", { name: /Inspect steps/i }));
    expect(screen.getByText(/Extract Q4 financial metrics/i)).toBeInTheDocument();

    // Deleted source citation is disabled cleanly
    const deletedCitBtn = screen.getByRole("button", {
      name: /removed_memo\.pdf • Page 1/i,
    });
    expect(deletedCitBtn).toBeDisabled();

    // Active citation opens preview modal
    fireEvent.click(
      screen.getByRole("button", { name: /q4_financials\.pdf • Page 3/i })
    );
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(DOC_A.id, {
        pageNumber: 3,
        dpi: 150,
      });
    });
    expect(
      await screen.findByRole("button", { name: /Close Preview/i })
    ).toBeInTheDocument();
  });

  it("manages report generation, validates instructions, displays report history separately from chat, and handles session deletion confirmation", async () => {
    api.listResearchSessions.mockResolvedValue({
      items: [SESSION_1_SUMMARY],
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });
    api.getResearchSession.mockResolvedValue(SESSION_1_DETAIL);

    const GENERATED_REPORT = {
      report_id: "rep-100",
      session_id: "sess-1",
      report_title: "Executive Comparative Brief",
      report_type: "comparative_analysis",
      template_id: "comparison",
      executive_summary: "Synthesized revenue upside vs supplier risk exposure.",
      document: {
        id: "pdf-out-99",
        original_filename: "exec_brief.pdf",
      },
      generated_document_available: true,
      download_url: "/api/v1/documents/pdf-out-99/download",
      page_count: 4,
      sections_count: 3,
      citations: [
        {
          citation_number: 1,
          document_id: DOC_A.id,
          document_filename: DOC_A.original_filename,
          page_number: 2,
          page_end: 2,
          chunk_index: 1,
          content_hash: "h-rep",
          source_type: "digital_text",
          score: 0.88,
          excerpt: "Margin reached 62%.",
          document_available: true,
          preview_available: true,
        },
      ],
      source_documents_count: 2,
      insufficient_evidence: false,
      fonts_used: ["LiberationSans"],
      text_direction: "ltr",
      warnings: [],
      generation_metadata: {},
      created_at: "2026-12-27T10:00:00Z",
    };

    renderWithRouter();
    expect(await screen.findByText("Attached Session PDFs (2 / 10)")).toBeInTheDocument();

    // Switch to PDF Reports tab
    fireEvent.click(screen.getByRole("tab", { name: /PDF Reports/i }));
    expect(
      await screen.findByText("No PDF reports generated in this session yet")
    ).toBeInTheDocument();

    // Instructions validation
    fireEvent.click(screen.getByRole("button", { name: /Generate PDF Report/i }));
    expect(
      screen.getByText(/Enter report instructions of at least 3 characters/i)
    ).toBeInTheDocument();

    // Select Comparative Analysis and submit valid report
    fireEvent.click(screen.getByRole("button", { name: /Comparative Analysis/i }));
    fireEvent.change(screen.getByLabelText(/Report Title/i), {
      target: { value: "Executive Comparative Brief" },
    });
    fireEvent.change(screen.getByLabelText(/Report Instructions/i), {
      target: { value: "Compare revenue performance and vendor risk mitigation." },
    });

    api.generateResearchReport.mockResolvedValueOnce(GENERATED_REPORT);
    api.listResearchReports.mockResolvedValue({
      session_id: "sess-1",
      items: [
        GENERATED_REPORT,
        {
          ...GENERATED_REPORT,
          report_id: "rep-old-deleted",
          report_title: "Archived Old Report",
          generated_document_available: false,
          document: null,
        },
      ],
      total: 2,
      page: 1,
      page_size: 20,
      total_pages: 1,
      availability_warnings: [],
    });

    fireEvent.click(screen.getByRole("button", { name: /Generate PDF Report/i }));

    await waitFor(() => {
      expect(api.generateResearchReport).toHaveBeenCalledWith(
        "sess-1",
        expect.objectContaining({
          report_type: "comparative_analysis",
          title: "Executive Comparative Brief",
          instructions: "Compare revenue performance and vendor risk mitigation.",
          reasoning_mode: "deep",
          detail_level: "standard",
        })
      );
    });

    expect(
      await screen.findByText("Report Generated: Executive Comparative Brief")
    ).toBeInTheDocument();
    expect(screen.getByText("PDF Deleted / Unavailable")).toBeInTheDocument();

    // Download triggers existing document API
    fireEvent.click(screen.getByRole("button", { name: /Download Report PDF/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "pdf-out-99",
        "exec_brief.pdf"
      );
    });

    // Test session deletion confirmation flow
    api.deleteResearchSession.mockResolvedValueOnce({
      message: "Research session deleted successfully.",
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Delete Q4 Financial & Risk Review/i })
    );
    expect(await screen.findByText("Delete Research Session?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete Session" }));
    await waitFor(() => {
      expect(api.deleteResearchSession).toHaveBeenCalledWith("sess-1");
    });
  });

  it("displays BYOK setup warning banner cleanly when OpenAI API key is unconfigured", async () => {
    api.getAiChatStatus.mockResolvedValue({
      ai_configured: false,
      user_key_configured: false,
      encryption_configured: true,
    });

    renderWithRouter();

    expect(
      await screen.findByText(
        "Your personal OpenAI API key (BYOK) is not configured yet."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure AI Key/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
