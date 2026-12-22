import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import ExtractTablesPage, {
  buildTableCsv,
  escapeCsvCell,
} from "../pages/ExtractTablesPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getAiChatStatus: vi.fn(),
  extractPdfTables: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-table-501",
  original_filename: "q4_financial_tables.pdf",
  file_size: 412000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-22T15:00:00Z",
  updated_at: "2026-12-22T15:00:00Z",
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

function renderTables(initialEntry = "/tools/extract-pdf-tables") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/extract-pdf-tables"
            element={
              <ProtectedRoute>
                <ExtractTablesPage />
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

describe("Phase 12 Task 4 Frontend Table and Structured Data Extraction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-table-export");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Table Tester",
      email: "tables@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Table & Data Extraction in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderTables("/tools");
    const link = await screen.findByRole("link", {
      name: /Table & Data Extraction/i,
    });
    expect(link).toHaveAttribute("href", "/tools/extract-pdf-tables");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderTables("/tools/extract-pdf-tables");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("extracts multiple tables, renders horizontal scroll, previews pages, copies, and exports RFC 4180 CSV + JSON", async () => {
    let resolveExtract;
    api.extractPdfTables.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExtract = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderTables("/tools/extract-pdf-tables");

    fireEvent.click(
      await screen.findByRole("button", { name: /q4_financial_tables\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Extract Tables$/i }));

    expect(
      await screen.findByText(/Detecting & Structuring Tables/i)
    ).toBeInTheDocument();
    expect(api.extractPdfTables).toHaveBeenCalledWith(SAMPLE_PDF.id);

    const wideHeaders = [
      "SKU",
      "Description",
      "Region",
      "Q1 Revenue",
      "Q2 Revenue",
      "Notes",
    ];
    const table1 = {
      table_id: "table_1",
      title: "Regional Breakdown, 2026",
      page_numbers: [1, 2],
      headers: wideHeaders,
      rows: [
        {
          row_index: 0,
          cells: [
            "A-100",
            'Enterprise "Pro", Tier',
            "APAC",
            "$1,250.50",
            "$1,400.00",
            "Line 1\nLine 2",
          ],
        },
        {
          row_index: 1,
          cells: ["B-200", "Standard Plan", "EU", "$500.00", "", ""],
        },
      ],
      row_count: 2,
      column_count: 6,
      extraction_source: "digital_text",
      extraction_method: "native_pdf",
      merged_across_pages: true,
      confidence: "high",
    };
    const table2 = {
      table_id: "table_2",
      title: "OCR Expense Summary",
      page_numbers: [4],
      headers: ["Category", "Amount"],
      rows: [{ row_index: 0, cells: ["Cloud Hosting", "$320.00"] }],
      row_count: 1,
      column_count: 2,
      extraction_source: "ocr",
      extraction_method: "ocr",
      merged_across_pages: false,
      confidence: "medium",
    };

    resolveExtract({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      tables: [table1, table2],
      total_tables: 2,
      total_pages: 4,
      digital_pages_count: 3,
      ocr_pages_count: 1,
      ai_assisted: true,
      truncated: true,
      warnings: [
        "Processed the first 16 table AI batches; later ambiguous pages were omitted.",
      ],
      insufficient_information: false,
      model_used: "gpt-4o-mini",
    });

    expect(await screen.findByText("2 Tables Found")).toBeInTheDocument();
    expect(screen.getByText("Regional Breakdown, 2026")).toBeInTheDocument();
    expect(screen.getByText("OCR Expense Summary")).toBeInTheDocument();
    expect(screen.getByText("$1,250.50")).toBeInTheDocument();
    expect(screen.getByText("Native PDF")).toBeInTheDocument();
    expect(screen.getByText("OCR")).toBeInTheDocument();
    expect(screen.getByText("Merged Across Pages")).toBeInTheDocument();
    expect(screen.getByText("Partial Extraction Notice")).toBeInTheDocument();

    // Wide table has horizontal scroll wrapper
    expect(screen.getByTestId("table-scroll-table_1")).toHaveClass(
      "overflow-x-auto"
    );

    // Open page preview modal for page 2
    fireEvent.click(screen.getByRole("button", { name: /^Page 2$/i }));
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });

    // Individual copy table
    const copyTableButtons = screen.getAllByRole("button", {
      name: /^Copy Table$/i,
    });
    fireEvent.click(copyTableButtons[0]);
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain("$1,250.50");

    // Copy all tables
    fireEvent.click(screen.getByRole("button", { name: /Copy All Tables/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2);
    });
    expect(navigator.clipboard.writeText.mock.calls[1][0]).toContain(
      "OCR Expense Summary"
    );

    // RFC 4180 CSV escaping checks
    expect(escapeCsvCell('Enterprise "Pro", Tier')).toBe(
      '"Enterprise ""Pro"", Tier"'
    );
    expect(escapeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
    const csvOutput = buildTableCsv(table1);
    expect(csvOutput).toContain('"$1,250.50"');
    expect(csvOutput).toContain('"Enterprise ""Pro"", Tier"');

    // Individual CSV download + All JSON download
    window.URL.createObjectURL.mockClear();
    const csvButtons = screen.getAllByRole("button", {
      name: /^Download CSV$/i,
    });
    fireEvent.click(csvButtons[0]);
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(window.URL.createObjectURL.mock.calls[0][0].type).toContain("text/csv");
    expect(window.URL.createObjectURL.mock.calls[1][0].type).toContain("application/json");
  });

  it("handles empty tables, BYOK guidance banner without blocking deterministic extraction, and API errors", async () => {
    // 1. Missing BYOK shows guidance banner + /settings/ai link, yet keeps Extract Tables enabled for deterministic digital tables
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    api.extractPdfTables.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      tables: [],
      total_tables: 0,
      total_pages: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      ai_assisted: false,
      truncated: false,
      warnings: [],
      insufficient_information: true,
      model_used: null,
    });

    const emptyRender = renderTables("/tools/extract-pdf-tables");
    expect(
      await screen.findByText(
        /Your OpenAI API key is not configured for scanned or borderless tables/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");

    fireEvent.click(
      await screen.findByRole("button", { name: /q4_financial_tables\.pdf/i })
    );
    const extractBtn = screen.getByRole("button", { name: /^Extract Tables$/i });
    expect(extractBtn).not.toBeDisabled();
    fireEvent.click(extractBtn);

    expect(
      await screen.findByText(/No tables were detected in this PDF/i)
    ).toBeInTheDocument();
    emptyRender.unmount();

    // 2. API failure displays error message + AI Settings link when API key error occurs
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfTables.mockRejectedValueOnce(
      new Error("OpenAI API key is required for scanned or borderless tables.")
    );
    renderTables("/tools/extract-pdf-tables");
    fireEvent.click(
      await screen.findByRole("button", { name: /q4_financial_tables\.pdf/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /^Extract Tables$/i }));
    expect(
      await screen.findByText(
        /OpenAI API key is required for scanned or borderless tables/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
