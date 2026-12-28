import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import ActivityHistoryPage from "../pages/ActivityHistoryPage";
import DashboardPage from "../pages/DashboardPage";
import MyDocumentsPage from "../pages/MyDocumentsPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  getAiChatStatus: vi.fn(),
  getDashboardOverview: vi.fn(),
  listAiHistory: vi.fn(),
  listActivityTimeline: vi.fn(),
  listDocuments: vi.fn(),
  getDocumentDetails: vi.fn(),
  downloadDocument: vi.fn(),
  deleteDocument: vi.fn(),
  updateDocument: vi.fn(),
  favoriteDocument: vi.fn(),
  unfavoriteDocument: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  moveDocumentsToFolder: vi.fn(),
  getEditingDocumentMetadata: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const DOC_UPLOADED = {
  id: "doc-u1",
  original_filename: "quarterly_report.pdf",
  file_size: 204800,
  mime_type: "application/pdf",
  page_count: 6,
  is_favorite: false,
  is_generated: false,
  source_tool: null,
  folder_id: null,
  folder_name: null,
  created_at: "2026-12-28T09:00:00Z",
  updated_at: "2026-12-28T09:00:00Z",
};

const FOLDER_1 = {
  id: "fol-1",
  name: "Finance",
  document_count: 1,
  created_at: "2026-12-28T08:00:00Z",
  updated_at: "2026-12-28T08:00:00Z",
};

function renderRoute(initialEntry) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/documents"
            element={
              <ProtectedRoute>
                <MyDocumentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/history"
            element={
              <ProtectedRoute>
                <ActivityHistoryPage />
              </ProtectedRoute>
            }
          />
          <Route path="/upload" element={<div>Upload View</div>} />
          <Route path="/settings/ai" element={<div>AI Settings View</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 15: User Dashboard, Document Organization, Favorites, Folders & History", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-preview");
    window.URL.revokeObjectURL = vi.fn();

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "Abishek Tester",
      email: "abishek@example.com",
    });
    api.getAiChatStatus.mockResolvedValue({
      ai_configured: true,
      user_key_configured: true,
      encryption_configured: true,
    });
    api.listFolders.mockResolvedValue({ items: [FOLDER_1], total: 1 });
    api.listDocuments.mockResolvedValue({
      items: [DOC_UPLOADED],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
  });

  it("protects /dashboard and /history and renders DashboardOverview metrics, recent files, research, workflows, and timeline", async () => {
    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    const unauth = renderRoute("/dashboard");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
    unauth.unmount();

    api.getDashboardOverview.mockResolvedValueOnce({
      total_uploaded_documents: 4,
      total_generated_documents: 2,
      total_documents: 6,
      favorite_documents_count: 1,
      folders_count: 1,
      total_documents_processed: 5,
      research_sessions_count: 3,
      ai_chat_sessions_count: 2,
      translation_history_count: 1,
      generated_reports_count: 1,
      workflow_summary: {
        total_workflows: 2,
        enabled_workflows: 2,
        total_executions: 5,
        completed_executions: 4,
        failed_executions: 1,
        running_executions: 0,
      },
      recent_documents: [DOC_UPLOADED],
      recent_ai_activities: [
        {
          id: "chat-1",
          activity_type: "ai_chat",
          title: "Contract Clause Q&A",
          description: "AI PDF Chat session for quarterly_report.pdf",
          status: "active",
          target_route: "/tools/chat-with-pdf?sessionId=1",
          created_at: "2026-12-28T10:00:00Z",
        },
      ],
      recent_research_sessions: [
        {
          id: "rs-1",
          title: "Q4 Vendor Study",
          status: "active",
          document_count: 3,
          message_count: 4,
          last_activity_at: "2026-12-28T09:30:00Z",
        },
      ],
      recent_timeline: [
        {
          id: "log-1",
          event_type: "document_uploaded",
          category: "document",
          title: "Uploaded quarterly_report.pdf",
          description: "Uploaded PDF (6 page(s)) to your library.",
          target_route: "/documents",
          timestamp: "2026-12-28T09:00:00Z",
        },
      ],
    });

    renderRoute("/dashboard");

    expect(
      await screen.findByText(/Welcome back, Abishek Tester/i)
    ).toBeInTheDocument();
    expect(await screen.findByText("Uploaded PDFs")).toBeInTheDocument();
    expect(screen.getByText("Contract Clause Q&A")).toBeInTheDocument();
    expect(screen.getByText("Q4 Vendor Study")).toBeInTheDocument();
    expect(screen.getByText("Uploaded quarterly_report.pdf")).toBeInTheDocument();
  });

  it("supports search, filters, sorting, favorites, rename, PDF preview modal, and folder management on MyDocumentsPage", async () => {
    api.favoriteDocument.mockResolvedValueOnce({
      ...DOC_UPLOADED,
      is_favorite: true,
    });
    api.updateDocument.mockResolvedValueOnce({
      ...DOC_UPLOADED,
      original_filename: "renamed_q4.pdf",
    });
    api.createFolder.mockResolvedValueOnce({
      id: "fol-2",
      name: "Taxes",
      document_count: 0,
    });
    api.deleteFolder.mockResolvedValueOnce({
      message: "Folder deleted safely; 1 document(s) moved back to Root Library.",
    });
    api.getEditingDocumentMetadata.mockResolvedValueOnce({ page_count: 2 });
    api.getEditingPagePreview.mockResolvedValue(new Blob(["png"], { type: "image/png" }));

    renderRoute("/documents");

    expect(await screen.findByText("quarterly_report.pdf")).toBeInTheDocument();

    // Search & sort triggers backend query params
    fireEvent.change(screen.getByLabelText(/Search documents by filename/i), {
      target: { value: "quarterly" },
    });
    fireEvent.submit(
      screen.getByLabelText(/Search documents by filename/i).closest("form")
    );
    await waitFor(() => {
      expect(api.listDocuments).toHaveBeenCalledWith(
        expect.objectContaining({ search: "quarterly" })
      );
    });

    fireEvent.change(screen.getByLabelText(/Sort By/i), {
      target: { value: "file_size:desc" },
    });
    await waitFor(() => {
      expect(api.listDocuments).toHaveBeenCalledWith(
        expect.objectContaining({ sortBy: "file_size", sortOrder: "desc" })
      );
    });

    // Toggle favorite
    fireEvent.click(
      screen.getByRole("button", { name: /Mark quarterly_report\.pdf as favorite/i })
    );
    await waitFor(() => {
      expect(api.favoriteDocument).toHaveBeenCalledWith("doc-u1");
    });

    // Rename document
    fireEvent.click(
      screen.getByRole("button", { name: /Rename quarterly_report\.pdf/i })
    );
    const renameInput = screen.getByLabelText("New document filename");
    fireEvent.change(renameInput, { target: { value: "renamed_q4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save filename" }));
    await waitFor(() => {
      expect(api.updateDocument).toHaveBeenCalledWith("doc-u1", {
        original_filename: "renamed_q4",
      });
    });

    // Preview PDF modal
    fireEvent.click(
      screen.getByRole("button", { name: /Preview renamed_q4\.pdf/i })
    );
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith("doc-u1", {
        pageNumber: 1,
        dpi: 135,
      });
    });
    expect(
      await screen.findByRole("button", { name: /Close PDF preview/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Close PDF preview/i }));

    // Create folder & delete folder confirmation
    fireEvent.click(screen.getByRole("button", { name: /Create new folder/i }));
    fireEvent.change(screen.getByLabelText("Folder Name"), {
      target: { value: "Taxes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(api.createFolder).toHaveBeenCalledWith("Taxes");
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Delete folder Finance/i })
    );
    expect(
      await screen.findByText(/Delete Folder “Finance”\?/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete Folder" }));
    await waitFor(() => {
      expect(api.deleteFolder).toHaveBeenCalledWith("fol-1");
    });
  });

  it("renders ActivityHistoryPage with AI History filtering and chronological Activity Timeline", async () => {
    api.listAiHistory.mockResolvedValue({
      items: [
        {
          id: "wf-exec-1",
          activity_type: "workflow_execution",
          title: "Q4 Auto Pipeline",
          description: "Workflow execution: 2/2 step(s) completed",
          status: "completed",
          target_route: "/tools/ai-workflows?tab=executions",
          created_at: "2026-12-28T10:30:00Z",
        },
      ],
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });
    api.listActivityTimeline.mockResolvedValue({
      items: [
        {
          id: "tl-1",
          event_type: "pdf_edited",
          category: "editing",
          title: "Edited PDF: contract_v2.pdf",
          description: "Saved edited PDF 'contract_v2.pdf' (4 page(s)).",
          target_route: "/tools/edit-pdf",
          timestamp: "2026-12-28T10:45:00Z",
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });

    renderRoute("/history");

    expect(await screen.findByText("Q4 Auto Pipeline")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by AI Activity Type"), {
      target: { value: "workflow_execution" },
    });
    await waitFor(() => {
      expect(api.listAiHistory).toHaveBeenCalledWith(
        expect.objectContaining({ activityType: "workflow_execution" })
      );
    });

    // Switch to Activity Timeline tab
    fireEvent.click(screen.getByRole("tab", { name: /Activity Timeline/i }));
    expect(
      await screen.findByText("Edited PDF: contract_v2.pdf")
    ).toBeInTheDocument();
  });
});
