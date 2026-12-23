import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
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
  generatePdfReport: vi.fn(),
  exportPdfReport: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-report-1001",
  original_filename: "msa_2027_final.pdf",
  file_size: 460000,
  mime_type: "application/pdf",
  page_count: 6,
  created_at: "2026-12-23T03:10:00Z",
  updated_at: "2026-12-23T03:10:00Z",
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

function renderReports(initialEntry = "/tools/structured-report") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/structured-report"
            element={
              <ProtectedRoute>
                <StructuredReportPage />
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

describe("Phase 12 Task 9 Frontend AI Structured Reports and Export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-report");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Reports Tester",
      email: "reports@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires AI Structured Reports in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderReports("/tools");
    const link = await screen.findByRole("link", {
      name: /AI Structured Reports/i,
    });
    expect(link).toHaveAttribute("href", "/tools/structured-report");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderReports("/tools/structured-report");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("configures report template & custom sections, generates report, previews pages, copies, and exports JSON/TXT/CSV/PDF", async () => {
    let resolveReport;
    api.generatePdfReport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReport = resolve;
        })
    );
    api.exportPdfReport.mockImplementation(async (_rep, fmt) => ({
      blob: new Blob(["data"], { type: "application/octet-stream" }),
      filename: `msa_2027_final_financial_report.${fmt}`,
    }));
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderReports("/tools/structured-report");

    fireEvent.click(
      await screen.findByRole("button", { name: /msa_2027_final\.pdf/i })
    );

    // Select Financial Report template, disable Action Items checkbox, add custom instructions
    fireEvent.change(screen.getByLabelText(/Report Template/i), {
      target: { value: "FINANCIAL_REPORT" },
    });
    const actionItemsCheckbox = screen.getByLabelText(/^Action Items$/i);
    expect(actionItemsCheckbox).toBeChecked();
    fireEvent.click(actionItemsCheckbox);
    expect(actionItemsCheckbox).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(/Custom Focus Instructions/i), {
      target: { value: "Focus on Q4 fee schedule." },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /^Generate Report$/i })
    );

    expect(
      await screen.findByText(/Generating Structured Report/i)
    ).toBeInTheDocument();
    expect(api.generatePdfReport).toHaveBeenCalledWith(
      expect.objectContaining({
        document_id: SAMPLE_PDF.id,
        report_type: "FINANCIAL_REPORT",
        custom_instructions: "Focus on Q4 fee schedule.",
        include_action_items: false,
        include_financial_information: true,
      })
    );

    const mockReport = {
      document: {
        document_id: SAMPLE_PDF.id,
        filename: SAMPLE_PDF.original_filename,
        total_pages: 6,
        digital_pages_count: 6,
        ocr_pages_count: 0,
      },
      report_type: "FINANCIAL_REPORT",
      report_title: "Financial Analysis Report — msa_2027_final.pdf",
      generated_at: "2026-12-23T03:15:00Z",
      sections_included: [
        "document_overview",
        "executive_summary",
        "important_insights",
        "financial_information",
        "conclusion",
      ],
      sections: [
        {
          section_id: "financial_information",
          title: "Financial Information",
          content: "Total annual fee is ₹600,000 plus 18% GST.",
          items: [
            {
              label: "Annual Contract Value",
              detail: "Fixed baseline service fee.",
              value: "₹600,000",
              importance: "HIGH",
              status: null,
              page_references: [4],
            },
          ],
          page_references: [4],
          basis: "EVIDENCE",
        },
      ],
      key_findings: ["Fixed monthly fee ₹50,000 across 12 months."],
      important_warnings: ["Auto-renewal activates 30 days prior to expiry."],
      limitations: ["Appendix C pricing table excluded by request."],
      insufficient_information: false,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    };

    resolveReport(mockReport);

    expect(
      await screen.findByText("Financial Analysis Report — msa_2027_final.pdf")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Financial Information" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Fixed monthly fee ₹50,000 across 12 months.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Auto-renewal activates 30 days prior to expiry.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Appendix C pricing table excluded by request.")
    ).toBeInTheDocument();

    // Preview page reference
    const page4Buttons = screen.getAllByRole("button", { name: /^Page 4$/i });
    fireEvent.click(page4Buttons[0]);
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 4,
        dpi: 150,
      });
    });

    // Copy readable report
    fireEvent.click(screen.getByRole("button", { name: /Copy Report/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "Financial Analysis Report"
    );

    // Export JSON, TXT, CSV, PDF
    for (const fmt of ["json", "txt", "csv", "pdf"]) {
      fireEvent.click(
        screen.getByRole("button", {
          name: new RegExp(`Export ${fmt.toUpperCase()}`, "i"),
        })
      );
      await waitFor(() => {
        expect(api.exportPdfReport).toHaveBeenCalledWith(mockReport, fmt);
      });
    }
  });

  it("handles BYOK warning and API errors cleanly", async () => {
    // 1. BYOK missing disables action & links /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderReports("/tools/structured-report");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for AI Structured Reports/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", { name: /msa_2027_final\.pdf/i })
    );
    expect(
      screen.getByRole("button", { name: /^Generate Report$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. API failure displays error message + Open AI Settings button
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.generatePdfReport.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderReports("/tools/structured-report");
    fireEvent.click(
      await screen.findByRole("button", { name: /msa_2027_final\.pdf/i })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Generate Report$/i })
    );
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
