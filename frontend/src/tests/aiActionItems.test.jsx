import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import ActionItemsPage from "../pages/ActionItemsPage";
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
  extractPdfActionItems: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-actions-901",
  original_filename: "compliance_schedule_2027.pdf",
  file_size: 420000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-23T03:00:00Z",
  updated_at: "2026-12-23T03:00:00Z",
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

function renderActionItems(initialEntry = "/tools/action-items") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/action-items"
            element={
              <ProtectedRoute>
                <ActionItemsPage />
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

describe("Phase 12 Task 7 Frontend AI Action Items and Deadlines", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-actions");
    window.URL.revokeObjectURL = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Actions Tester",
      email: "actions@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(READY_STATUS);
  });

  it("wires Action Items & Deadlines in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsRender = renderActionItems("/tools");
    const link = await screen.findByRole("link", {
      name: /Action Items & Deadlines/i,
    });
    expect(link).toHaveAttribute("href", "/tools/action-items");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderActionItems("/tools/action-items");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("extracts actions, explicit/relative/recurring deadlines, badges, assignees, previews pages, copies, and exports JSON", async () => {
    let resolveActions;
    api.extractPdfActionItems.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveActions = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderActionItems("/tools/action-items");

    fireEvent.click(
      await screen.findByRole("button", {
        name: /compliance_schedule_2027\.pdf/i,
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Action Items$/i })
    );

    expect(
      await screen.findByText(/Extracting Action Items & Deadlines/i)
    ).toBeInTheDocument();
    expect(api.extractPdfActionItems).toHaveBeenCalledWith(SAMPLE_PDF.id);

    resolveActions({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      reference_date: "2027-01-01",
      action_items: [
        {
          id: "action-1",
          title: "Submit Tax Filing",
          description: "Upload signed corporate tax schedules.",
          assigned_to: "Priya Nair",
          priority: "HIGH",
          status: "PENDING",
          obligation_type: "MANDATORY",
          deadline: "2027-01-15",
          deadline_text: "On or before 15 January 2027",
          deadline_timezone: "EST",
          deadline_type: "EXPLICIT_DATE",
          source_page_references: [2],
          supporting_text: "Schedules must be submitted on or before 15 January 2027.",
          certainty: "EXPLICIT",
        },
        {
          id: "action-2",
          title: "Complete Vendor Audit",
          description: "Internal team verifies supplier certificates.",
          assigned_to: "Operations Team",
          priority: "MEDIUM",
          status: "IN_PROGRESS",
          obligation_type: "CONDITIONAL",
          deadline: null,
          deadline_text: "Within 30 days",
          deadline_timezone: null,
          deadline_type: "RELATIVE_DATE",
          source_page_references: [3],
          supporting_text: "Audit within 30 days if vendor tier exceeds limit.",
          certainty: "EXPLICIT",
        },
      ],
      upcoming_deadlines: [
        {
          title: "Submit Tax Filing",
          deadline: "2027-01-15",
          deadline_text: "On or before 15 January 2027",
          deadline_type: "EXPLICIT_DATE",
          deadline_timezone: "EST",
          assigned_to: "Priya Nair",
          priority: "HIGH",
          temporal_relation: "UPCOMING",
          source_page_references: [2],
        },
        {
          title: "Complete Vendor Audit",
          deadline: null,
          deadline_text: "Within 30 days",
          deadline_type: "RELATIVE_DATE",
          deadline_timezone: null,
          assigned_to: "Operations Team",
          priority: "MEDIUM",
          temporal_relation: "UNDETERMINED",
          source_page_references: [3],
        },
      ],
      recurring_actions: [
        {
          title: "Monthly Compliance Review",
          description: "Prepare monthly status summary.",
          cadence: "Monthly on the 1st",
          assigned_to: "Compliance Office",
          priority: "LOW",
          source_page_references: [4],
          supporting_text: "Monthly status summary due on the 1st.",
        },
      ],
      follow_up_requirements: [
        {
          category: "APPROVAL",
          description: "Obtain CFO approval before wire release.",
          counterparty: "CFO",
          deadline_text: "2027-01-14",
          source_page_references: [2],
        },
      ],
      important_notes: ["Late filings trigger statutory review."],
      insufficient_information: false,
      total_pages: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      chunks_processed: 4,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    expect(await screen.findByText("2 Action Items")).toBeInTheDocument();
    expect(screen.getAllByText("Submit Tax Filing").length).toBeGreaterThan(0);
    expect(screen.getByText("Priya Nair")).toBeInTheDocument();
    expect(screen.getByText("HIGH")).toBeInTheDocument();
    expect(screen.getByText("PENDING")).toBeInTheDocument();
    expect(screen.getByText("IN PROGRESS")).toBeInTheDocument();
    expect(screen.getAllByText(/Explicit Date/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Relative Deadline/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Monthly Compliance Review")).toBeInTheDocument();
    expect(screen.getByText("Monthly on the 1st")).toBeInTheDocument();

    // Open PDF page preview modal
    const page2Buttons = screen.getAllByRole("button", { name: /^Page 2$/i });
    fireEvent.click(page2Buttons[0]);
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });

    // Copy report
    fireEvent.click(screen.getByRole("button", { name: /Copy Report/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain(
      "Submit Tax Filing"
    );

    // Download JSON
    window.URL.createObjectURL.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.createObjectURL.mock.calls[0][0].type).toContain(
      "application/json"
    );
  });

  it("handles BYOK warning, empty action items, and API errors cleanly", async () => {
    // 1. BYOK missing disables action & links /settings/ai
    api.getAiChatStatus.mockResolvedValueOnce({
      ...READY_STATUS,
      ai_configured: false,
      user_key_configured: false,
    });
    const byokRender = renderActionItems("/tools/action-items");
    expect(
      await screen.findByText(
        /Your OpenAI API key is required for Action Items & Deadline Extraction/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Configure OpenAI API Key/i })
    ).toHaveAttribute("href", "/settings/ai");
    fireEvent.click(
      await screen.findByRole("button", {
        name: /compliance_schedule_2027\.pdf/i,
      })
    );
    expect(
      screen.getByRole("button", { name: /^Extract Action Items$/i })
    ).toBeDisabled();
    byokRender.unmount();

    // 2. Empty results notice
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfActionItems.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      reference_date: null,
      action_items: [],
      upcoming_deadlines: [],
      recurring_actions: [],
      follow_up_requirements: [],
      important_notes: [],
      insufficient_information: true,
      total_pages: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      chunks_processed: 1,
      representative_sampling_used: false,
      model_used: "gpt-4o-mini",
    });

    const emptyRender = renderActionItems("/tools/action-items");
    fireEvent.click(
      await screen.findByRole("button", {
        name: /compliance_schedule_2027\.pdf/i,
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Action Items$/i })
    );
    expect(
      await screen.findByText(
        /No actionable obligations or deadlines were found in this PDF/i
      )
    ).toBeInTheDocument();
    emptyRender.unmount();

    // 3. API failure displays error message + AI Settings button
    api.getAiChatStatus.mockResolvedValueOnce(READY_STATUS);
    api.extractPdfActionItems.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key.")
    );
    renderActionItems("/tools/action-items");
    fireEvent.click(
      await screen.findByRole("button", {
        name: /compliance_schedule_2027\.pdf/i,
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Extract Action Items$/i })
    );
    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open AI Settings/i })
    ).toHaveAttribute("href", "/settings/ai");
  });
});
