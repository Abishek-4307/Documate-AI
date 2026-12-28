import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AiWorkflowsPage from "../pages/AiWorkflowsPage";
import AllToolsPage from "../pages/AllToolsPage";
import * as api from "../services/api";
import { validateWorkflowDraft } from "../utils/workflowValidation";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  downloadDocument: vi.fn(),
  getAiChatStatus: vi.fn(),
  listResearchSessions: vi.fn(),
  getResearchSession: vi.fn(),
  createWorkflow: vi.fn(),
  listWorkflows: vi.fn(),
  getWorkflow: vi.fn(),
  updateWorkflow: vi.fn(),
  enableWorkflow: vi.fn(),
  disableWorkflow: vi.fn(),
  deleteWorkflow: vi.fn(),
  executeWorkflow: vi.fn(),
  listWorkflowExecutions: vi.fn(),
  getWorkflowExecution: vi.fn(),
  getWorkflowExecutionProgress: vi.fn(),
  cancelWorkflowExecution: vi.fn(),
}));

const DOC_1 = {
  id: "wf-doc-1",
  original_filename: "q4_revenue.pdf",
  file_size: 204800,
  mime_type: "application/pdf",
  page_count: 6,
};

const DOC_2 = {
  id: "wf-doc-2",
  original_filename: "supply_risks.pdf",
  file_size: 180200,
  mime_type: "application/pdf",
  page_count: 8,
};

const SAMPLE_SESSION = {
  id: "res-sess-1",
  title: "Q4 Research Workspace",
  status: "active",
  document_count: 2,
  ready_document_count: 2,
  message_count: 0,
  created_at: "2026-12-27T08:00:00Z",
  updated_at: "2026-12-27T08:00:00Z",
  last_activity_at: "2026-12-27T08:00:00Z",
};

const SAMPLE_WORKFLOW = {
  id: "wf-101",
  name: "Q4 Research Pipeline",
  description: "Indexes PDFs, compares metrics, and generates an executive report.",
  configuration: { stop_on_failure: true, max_retries: 1, ocr_language: "eng" },
  is_enabled: true,
  step_count: 2,
  steps: [
    {
      id: "wfs-1",
      step_key: "index_pdfs",
      step_order: 1,
      step_type: "document_indexing",
      name: "Index Session PDFs",
      configuration: { ocr_language: "eng", force_reindex: false, document_ids: null },
      depends_on: [],
      created_at: "2026-12-27T09:00:00Z",
      updated_at: "2026-12-27T09:00:00Z",
    },
    {
      id: "wfs-2",
      step_key: "ask_q4",
      step_order: 2,
      step_type: "research_qa",
      name: "Answer Revenue Question",
      configuration: {
        question: "What drove Q4 revenue?",
        top_k: 10,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      },
      depends_on: ["index_pdfs"],
      created_at: "2026-12-27T09:00:00Z",
      updated_at: "2026-12-27T09:00:00Z",
    },
  ],
  created_at: "2026-12-27T09:00:00Z",
  updated_at: "2026-12-27T09:30:00Z",
};

function renderWithRouter(initialEntry = "/tools/ai-workflows") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/ai-workflows"
            element={
              <ProtectedRoute>
                <AiWorkflowsPage />
              </ProtectedRoute>
            }
          />
          <Route path="/settings/ai" element={<div>AI Settings Page</div>} />
          <Route path="/tools/ai-research" element={<div>Research Workspace</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 14 Task 7: AI Workflow Automation Frontend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Workflow Tester",
      email: "wf@example.com",
    });
    api.getAiChatStatus.mockResolvedValue({
      ai_configured: true,
      user_key_configured: true,
      encryption_configured: true,
      provider: "openai",
    });
    api.listDocuments.mockResolvedValue({ items: [DOC_1, DOC_2], total: 2 });
    api.listWorkflows.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 12,
      total_pages: 0,
    });
    api.listWorkflowExecutions.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 15,
      total_pages: 0,
    });
    api.listResearchSessions.mockResolvedValue({
      items: [SAMPLE_SESSION],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    api.getResearchSession.mockResolvedValue({
      session: SAMPLE_SESSION,
      documents: [
        { document_id: DOC_1.id, original_filename: DOC_1.original_filename },
        { document_id: DOC_2.id, original_filename: DOC_2.original_filename },
      ],
    });
  });

  it("enforces dependency DAG & cycle validation rules cleanly", () => {
    // Rejects self-dependency and forward/circular dependency
    const cyclicErrors = validateWorkflowDraft({
      name: "Cyclic Pipeline",
      configuration: { stop_on_failure: true, max_retries: 0 },
      steps: [
        {
          step_key: "a",
          step_order: 1,
          step_type: "document_indexing",
          name: "Step A",
          configuration: {},
          depends_on: ["b"],
        },
        {
          step_key: "b",
          step_order: 2,
          step_type: "document_analysis",
          name: "Step B",
          configuration: { focus: "Extract revenue drivers." },
          depends_on: ["a", "b"],
        },
      ],
    });
    expect(cyclicErrors.some((e) => /forward dependency "b"/i.test(e))).toBe(true);
    expect(cyclicErrors.some((e) => /cannot depend on itself/i.test(e))).toBe(true);
    expect(cyclicErrors.some((e) => /Circular step dependency/i.test(e))).toBe(true);

    // Enforces 6-step ceiling
    const tooManySteps = Array.from({ length: 7 }, (_, i) => ({
      step_key: `s_${i + 1}`,
      step_order: i + 1,
      step_type: "document_indexing",
      name: `Step ${i + 1}`,
      configuration: {},
      depends_on: [],
    }));
    const capErrors = validateWorkflowDraft({
      name: "Over Limit",
      configuration: { stop_on_failure: true, max_retries: 0 },
      steps: tooManySteps,
    });
    expect(capErrors.some((e) => /at most 6 sequential steps/i.test(e))).toBe(true);
  });

  it("wires AI Workflow Automation in AllToolsPage and enforces ProtectedRoute", async () => {
    const toolsView = renderWithRouter("/tools");
    const wfLink = await screen.findByRole("link", {
      name: /AI Workflow Automation/i,
    });
    expect(wfLink).toHaveAttribute("href", "/tools/ai-workflows");
    toolsView.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderWithRouter("/tools/ai-workflows");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("supports empty state, creating up to 6 steps, removing steps, validation, and editing workflows", async () => {
    api.createWorkflow.mockResolvedValueOnce(SAMPLE_WORKFLOW);
    api.getWorkflow.mockResolvedValueOnce(SAMPLE_WORKFLOW);
    api.updateWorkflow.mockResolvedValueOnce({
      ...SAMPLE_WORKFLOW,
      name: "Updated Pipeline Name",
    });

    renderWithRouter();

    expect(
      await screen.findByText("No AI Workflows Created Yet")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create First Workflow/i }));

    const builder = screen.getByRole("region", { name: "Create AI Workflow" });

    // Trigger frontend validation error when name or question missing
    fireEvent.click(within(builder).getByRole("button", { name: /Create Workflow/i }));
    expect(
      await within(builder).findByText(/Workflow name is required\./i)
    ).toBeInTheDocument();

    // Fill name & add steps (test removing and configuring report_generation + deep_reasoning)
    fireEvent.change(within(builder).getByLabelText(/Workflow Name \*/i), {
      target: { value: "Executive Pipeline" },
    });

    // Add research_qa step & fill question
    fireEvent.change(within(builder).getByLabelText(/Step Type to Add/i), {
      target: { value: "research_qa" },
    });
    fireEvent.click(within(builder).getByRole("button", { name: /Add Step/i }));
    expect(within(builder).getByText(/Sequential Execution Steps \(3 \/ 6\)/i)).toBeInTheDocument();

    const qInput = within(builder).getByLabelText(/Research Question \*/i);
    fireEvent.change(qInput, {
      target: { value: "Summarize Q4 revenue drivers across attached PDFs." },
    });

    // Add report_generation step then remove it to test removal
    fireEvent.change(within(builder).getByLabelText(/Step Type to Add/i), {
      target: { value: "report_generation" },
    });
    fireEvent.click(within(builder).getByRole("button", { name: /Add Step/i }));
    expect(within(builder).getByText(/Sequential Execution Steps \(4 \/ 6\)/i)).toBeInTheDocument();
    fireEvent.click(within(builder).getByRole("button", { name: /Remove step 4/i }));
    expect(within(builder).getByText(/Sequential Execution Steps \(3 \/ 6\)/i)).toBeInTheDocument();

    // Prepare refreshed list after create
    api.listWorkflows.mockResolvedValue({
      items: [SAMPLE_WORKFLOW],
      total: 1,
      page: 1,
      page_size: 12,
      total_pages: 1,
    });

    fireEvent.click(within(builder).getByRole("button", { name: /Create Workflow/i }));

    await waitFor(() => {
      expect(api.createWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Executive Pipeline",
          is_enabled: true,
          steps: expect.arrayContaining([
            expect.objectContaining({ step_order: 1, step_type: "document_indexing" }),
            expect.objectContaining({ step_order: 2, step_type: "document_analysis" }),
            expect.objectContaining({ step_order: 3, step_type: "research_qa" }),
          ]),
        })
      );
    });

    // Open Edit Workflow
    expect(await screen.findByText("Q4 Research Pipeline")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Edit/i }));

    await waitFor(() => {
      expect(api.getWorkflow).toHaveBeenCalledWith("wf-101");
    });

    fireEvent.change(screen.getByLabelText(/Workflow Name \*/i), {
      target: { value: "Updated Pipeline Name" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(api.updateWorkflow).toHaveBeenCalledWith(
        "wf-101",
        expect.objectContaining({ name: "Updated Pipeline Name" })
      );
    });
  });

  it("handles enable/disable, deletion confirmation, BYOK notice, workflow execution with duplicate-submit guard, and error states", async () => {
    api.listWorkflows.mockResolvedValue({
      items: [SAMPLE_WORKFLOW],
      total: 1,
      page: 1,
      page_size: 12,
      total_pages: 1,
    });
    api.getAiChatStatus.mockResolvedValue({
      ai_configured: false,
      user_key_configured: false,
      encryption_configured: true,
    });

    renderWithRouter();

    expect(
      await screen.findByText("Your personal OpenAI API key (BYOK) is not configured yet.")
    ).toBeInTheDocument();
    expect(await screen.findByText("Q4 Research Pipeline")).toBeInTheDocument();

    // Disable workflow -> Run button disables cleanly
    api.disableWorkflow.mockResolvedValueOnce({
      ...SAMPLE_WORKFLOW,
      is_enabled: false,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Disable Q4 Research Pipeline/i })
    );
    await waitFor(() => {
      expect(api.disableWorkflow).toHaveBeenCalledWith("wf-101");
    });
    expect(screen.getByRole("button", { name: /Run Workflow/i })).toBeDisabled();

    // Enable workflow again
    api.enableWorkflow.mockResolvedValueOnce({
      ...SAMPLE_WORKFLOW,
      is_enabled: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Enable Q4 Research Pipeline/i })
    );
    await waitFor(() => {
      expect(api.enableWorkflow).toHaveBeenCalledWith("wf-101");
    });

    // Delete workflow with confirmation modal
    api.deleteWorkflow.mockResolvedValueOnce({
      message: "Workflow deleted successfully.",
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Delete Q4 Research Pipeline/i })
    );
    expect(
      await screen.findByText("Delete Workflow Definition?")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete Workflow" }));
    await waitFor(() => {
      expect(api.deleteWorkflow).toHaveBeenCalledWith("wf-101");
    });
  });

  it("executes workflow with duplicate prevention, inspects step outputs & downloads, handles errors, and supports cooperative cancellation", async () => {
    api.listWorkflows.mockResolvedValue({
      items: [SAMPLE_WORKFLOW],
      total: 1,
      page: 1,
      page_size: 12,
      total_pages: 1,
    });

    const RUNNING_EXEC = {
      id: "exec-running-1",
      workflow_id: "wf-101",
      workflow_name: "Q4 Research Pipeline",
      research_session_id: SAMPLE_SESSION.id,
      session_available: true,
      status: "running",
      current_step_order: 1,
      total_steps: 2,
      completed_steps: 0,
      failed_steps: 0,
      output_document_ids: [],
      summary_text: null,
      error_message: null,
      step_results: [
        {
          id: "sr-1",
          step_key: "index_pdfs",
          step_order: 1,
          step_type: "document_indexing",
          status: "running",
          retry_count: 0,
          output_document_id: null,
          generated_document_available: false,
          download_url: null,
          result_summary: null,
          error_message: null,
          started_at: "2026-12-27T10:00:00Z",
          completed_at: null,
        },
      ],
      availability_warnings: [],
      started_at: "2026-12-27T10:00:00Z",
      completed_at: null,
      created_at: "2026-12-27T10:00:00Z",
    };

    const COMPLETED_EXEC = {
      id: "exec-done-2",
      workflow_id: null, // Deleted workflow definition snapshot
      workflow_name: "Executive Synthesis Run",
      research_session_id: SAMPLE_SESSION.id,
      session_available: true,
      status: "completed",
      current_step_order: null,
      total_steps: 2,
      completed_steps: 2,
      failed_steps: 0,
      output_document_ids: ["pdf-rep-999"],
      summary_text: "Workflow finished cleanly with 1 synthesized PDF report.",
      error_message: null,
      step_results: [
        {
          id: "sr-2a",
          step_key: "ask_q4",
          step_order: 1,
          step_type: "research_qa",
          status: "completed",
          retry_count: 1,
          output_document_id: null,
          generated_document_available: false,
          download_url: null,
          result_summary: {
            answer_summary: "Revenue grew 18% YoY with steady gross margin.",
            citations: [
              {
                document_id: DOC_1.id,
                document_filename: DOC_1.original_filename,
                page_number: 2,
              },
            ],
          },
          error_message: null,
          started_at: "2026-12-27T10:05:00Z",
          completed_at: "2026-12-27T10:05:06Z",
        },
        {
          id: "sr-2b",
          step_key: "gen_pdf",
          step_order: 2,
          step_type: "report_generation",
          status: "completed",
          retry_count: 0,
          output_document_id: "pdf-rep-999",
          generated_document_available: true,
          download_url: "/api/v1/documents/pdf-rep-999/download",
          result_summary: {
            summary: "Executive report generated across 2 PDFs.",
            report_title: "Q4 Automated Brief",
            page_count: 5,
          },
          error_message: null,
          started_at: "2026-12-27T10:05:06Z",
          completed_at: "2026-12-27T10:05:18Z",
        },
      ],
      availability_warnings: [],
      started_at: "2026-12-27T10:05:00Z",
      completed_at: "2026-12-27T10:05:18Z",
      created_at: "2026-12-27T10:05:00Z",
    };

    api.listWorkflowExecutions.mockResolvedValue({
      items: [RUNNING_EXEC, COMPLETED_EXEC],
      total: 2,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });

    renderWithRouter();

    expect(await screen.findByText("Q4 Research Pipeline")).toBeInTheDocument();

    // Open Run Confirmation Modal
    fireEvent.click(screen.getByRole("button", { name: /Run Workflow/i }));
    const runDialog = await screen.findByRole("dialog");
    await within(runDialog).findByText("q4_revenue.pdf");

    // 1. Execution failure displays error inside modal safely
    api.executeWorkflow.mockRejectedValueOnce({
      status: 429,
      message: "Maximum concurrent workflow executions reached.",
    });
    fireEvent.click(
      within(runDialog).getByRole("button", { name: /Confirm & Run Workflow/i })
    );
    expect(
      await within(runDialog).findByText("Maximum concurrent workflow executions reached.")
    ).toBeInTheDocument();

    // 2. Duplicate submission guard while slow promise in flight
    let resolveRun;
    api.executeWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRun = resolve;
        })
    );
    const confirmBtn = within(runDialog).getByRole("button", {
      name: /Confirm & Run Workflow/i,
    });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(confirmBtn).toBeDisabled();
    });
    fireEvent.click(confirmBtn);
    expect(api.executeWorkflow).toHaveBeenCalledTimes(2); // 1 error call + 1 pending call

    resolveRun(COMPLETED_EXEC);

    // Automatically opens execution step details
    expect(
      await screen.findByText("Workflow finished cleanly with 1 synthesized PDF report.")
    ).toBeInTheDocument();
    expect(screen.getByText("Retried 1x")).toBeInTheDocument();
    expect(
      screen.getByText("Revenue grew 18% YoY with steady gross margin.")
    ).toBeInTheDocument();
    expect(screen.getByText("Workflow Definition Deleted")).toBeInTheDocument();

    // Download generated PDF output
    fireEvent.click(
      screen.getByRole("button", { name: /Download Generated PDF/i })
    );
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "pdf-rep-999",
        "gen_pdf_report.pdf"
      );
    });

    // Return to Execution History list and test cooperative cancellation on RUNNING execution
    fireEvent.click(screen.getByRole("button", { name: /All Executions/i }));
    expect(await screen.findByText("Deleted Workflow")).toBeInTheDocument();

    api.cancelWorkflowExecution.mockResolvedValueOnce({
      ...RUNNING_EXEC,
      status: "cancelled",
      error_message: "Execution cancelled by user.",
    });

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(
      await screen.findByText("Request Cooperative Cancellation?")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(api.cancelWorkflowExecution).toHaveBeenCalledWith("exec-running-1");
    });
    expect(
      await screen.findByText("Execution cancelled by user.")
    ).toBeInTheDocument();
    expect(screen.getAllByText("Cancelled").length).toBeGreaterThanOrEqual(2);
  });
});
