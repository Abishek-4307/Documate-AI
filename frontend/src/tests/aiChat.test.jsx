import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AiPdfChatPage from "../pages/AiPdfChatPage";
import AiSettingsPage from "../pages/AiSettingsPage";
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
  getUserAiConfig: vi.fn(),
  saveUserAiConfig: vi.fn(),
  deleteUserAiConfig: vi.fn(),
  getDocumentIndexStatus: vi.fn(),
  indexDocumentForChat: vi.fn(),
  createChatSession: vi.fn(),
  listChatSessions: vi.fn(),
  getChatSessionDetail: vi.fn(),
  deleteChatSession: vi.fn(),
  askChatQuestion: vi.fn(),
  getEditingPagePreview: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-ai-101",
  original_filename: "service_agreement.pdf",
  file_size: 320000,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-19T08:00:00Z",
  updated_at: "2026-12-19T08:00:00Z",
};

const SAMPLE_STATUS = {
  ai_configured: true,
  user_key_configured: true,
  encryption_configured: true,
  provider: "openai",
  llm_model: "gpt-4o-mini",
  embedding_model: "text-embedding-3-small",
  embedding_dimensions: 1536,
  vector_storage_backend: "postgresql_json_cosine",
  pgvector_available: false,
  notes: ["BYOK enabled."],
};

function renderWithRouter(initialEntry = "/tools/chat-with-pdf") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/chat-with-pdf"
            element={
              <ProtectedRoute>
                <AiPdfChatPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/ai"
            element={
              <ProtectedRoute>
                <AiSettingsPage />
              </ProtectedRoute>
            }
          />
          <Route path="/profile" element={<div>Profile Page</div>} />
          <Route path="/login" element={<div>Login Gate</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("Phase 11 Frontend AI PDF Chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.URL.createObjectURL = vi.fn(() => "blob:mock-page-preview");
    window.URL.revokeObjectURL = vi.fn();

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      full_name: "AI Chat Tester",
      email: "ai-tester@example.com",
    });
    api.listDocuments.mockResolvedValue({ items: [SAMPLE_PDF], total: 1 });
    api.getAiChatStatus.mockResolvedValue(SAMPLE_STATUS);
    api.getDocumentIndexStatus.mockResolvedValue({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      status: "not_indexed",
      chunk_count: 0,
      digital_pages_count: 0,
      ocr_pages_count: 0,
      needs_reindex: true,
    });
    api.listChatSessions.mockResolvedValue({ sessions: [], total: 0 });
  });

  it("wires Chat with PDF in AllToolsPage and enforces ProtectedRoute for unauthenticated visitors", async () => {
    const toolsRender = renderWithRouter("/tools");
    expect(
      await screen.findByRole("heading", { name: "AI PDF Assistant" })
    ).toBeInTheDocument();
    const chatLink = screen.getByRole("link", { name: /Chat with PDF/i });
    expect(chatLink).toHaveAttribute("href", "/tools/chat-with-pdf");
    toolsRender.unmount();

    api.getCurrentUser.mockRejectedValueOnce(new Error("Unauthorized"));
    renderWithRouter("/tools/chat-with-pdf");
    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("renders workspace, indexes a document, sends a question, displays citations, and previews cited page", async () => {
    api.indexDocumentForChat.mockResolvedValueOnce({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      status: "ready",
      chunk_count: 6,
      digital_pages_count: 3,
      ocr_pages_count: 1,
      embedding_provider: "openai",
      embedding_model: "text-embedding-3-small",
      needs_reindex: false,
    });

    const newSession = {
      id: "sess-1",
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      title: "New PDF Chat",
      message_count: 0,
      created_at: "2026-12-19T08:10:00Z",
      updated_at: "2026-12-19T08:10:00Z",
    };
    api.createChatSession.mockResolvedValueOnce(newSession);

    let resolveAsk;
    api.askChatQuestion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAsk = resolve;
        })
    );
    api.getEditingPagePreview.mockResolvedValueOnce(
      new Blob(["png"], { type: "image/png" })
    );

    renderWithRouter("/tools/chat-with-pdf");

    const docButton = await screen.findByRole("button", {
      name: /service_agreement\.pdf/i,
    });
    fireEvent.click(docButton);

    await waitFor(() => {
      expect(api.getDocumentIndexStatus).toHaveBeenCalledWith(SAMPLE_PDF.id);
    });
    expect(screen.getByText(/Not Indexed Yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Index PDF$/i }));
    await waitFor(() => {
      expect(api.indexDocumentForChat).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        forceReindex: false,
      });
    });
    expect(await screen.findByText(/Indexed & Ready/i)).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();

    const textarea = screen.getByLabelText(/Ask a question about this PDF/i);
    fireEvent.change(textarea, {
      target: { value: "What is the termination notice period?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    expect(
      await screen.findByText(/Searching document and generating grounded answer/i)
    ).toBeInTheDocument();

    resolveAsk({
      session: {
        ...newSession,
        title: "What is the termination notice period?",
        message_count: 2,
      },
      user_message: {
        id: "msg-1",
        session_id: "sess-1",
        role: "user",
        content: "What is the termination notice period?",
        citations: [],
        insufficient_evidence: false,
        created_at: "2026-12-19T08:11:00Z",
      },
      assistant_message: {
        id: "msg-2",
        session_id: "sess-1",
        role: "assistant",
        content: "Either party must give 30 days prior written notice.",
        citations: [
          {
            document_id: SAMPLE_PDF.id,
            document_filename: SAMPLE_PDF.original_filename,
            page_number: 2,
            page_end: 2,
            chunk_index: 3,
            source_type: "digital_text",
            score: 0.91,
            excerpt: "Either party may terminate with 30 days written notice.",
          },
        ],
        model_used: "gpt-4o-mini",
        insufficient_evidence: false,
        created_at: "2026-12-19T08:11:02Z",
      },
    });

    expect(
      await screen.findByText(/Either party must give 30 days prior written notice/i)
    ).toBeInTheDocument();
    const citeBtn = screen.getByRole("button", { name: /Page 2/i });
    fireEvent.click(citeBtn);

    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalledWith(SAMPLE_PDF.id, {
        pageNumber: 2,
        dpi: 150,
      });
    });
    expect(
      await screen.findByText(/Retrieved Excerpt \(Chunk #3\)/i)
    ).toBeInTheDocument();
  });

  it("restores persisted conversation history, starts a new conversation, and deletes conversations", async () => {
    const existingSession = {
      id: "sess-existing",
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      title: "Renewal Terms",
      message_count: 2,
      created_at: "2026-12-19T07:50:00Z",
      updated_at: "2026-12-19T07:55:00Z",
    };

    api.getDocumentIndexStatus.mockResolvedValue({
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      status: "ready",
      chunk_count: 4,
      digital_pages_count: 4,
      ocr_pages_count: 0,
      needs_reindex: false,
    });
    api.listChatSessions.mockResolvedValue({
      sessions: [existingSession],
      total: 1,
    });
    api.getChatSessionDetail.mockResolvedValue({
      session: existingSession,
      messages: [
        {
          id: "u1",
          session_id: "sess-existing",
          role: "user",
          content: "When does it renew?",
          citations: [],
          insufficient_evidence: false,
          created_at: "2026-12-19T07:51:00Z",
        },
        {
          id: "a1",
          session_id: "sess-existing",
          role: "assistant",
          content: "It renews annually unless cancelled.",
          citations: [],
          insufficient_evidence: false,
          created_at: "2026-12-19T07:51:02Z",
        },
      ],
    });
    api.createChatSession.mockResolvedValueOnce({
      id: "sess-fresh",
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      title: "New PDF Chat",
      message_count: 0,
      created_at: "2026-12-19T08:20:00Z",
      updated_at: "2026-12-19T08:20:00Z",
    });
    api.deleteChatSession.mockResolvedValueOnce({
      message: "Chat session deleted successfully.",
    });

    renderWithRouter("/tools/chat-with-pdf");

    fireEvent.click(
      await screen.findByRole("button", { name: /service_agreement\.pdf/i })
    );

    expect(
      await screen.findByText(/It renews annually unless cancelled/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New Chat/i }));
    await waitFor(() => {
      expect(api.createChatSession).toHaveBeenCalledWith({
        document_id: SAMPLE_PDF.id,
      });
    });

    const deleteBtn = screen.getByRole("button", {
      name: /Delete conversation Renewal Terms/i,
    });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(api.deleteChatSession).toHaveBeenCalledWith("sess-existing");
    });
    expect(
      screen.queryByRole("button", { name: /Delete conversation Renewal Terms/i })
    ).not.toBeInTheDocument();
  });

  it("requires personal OpenAI API key in AI PDF Chat, disables AI actions, links to AI Settings, and surfaces rejected-key errors", async () => {
    api.getAiChatStatus.mockResolvedValueOnce({
      ...SAMPLE_STATUS,
      ai_configured: false,
      user_key_configured: false,
      encryption_configured: true,
    });
    api.getUserAiConfig.mockResolvedValue({
      configured: false,
      provider: "openai",
      masked_key: null,
      encryption_ready: true,
      llm_model: "gpt-4o-mini",
      embedding_model: "text-embedding-3-small",
    });

    const unconfiguredRender = renderWithRouter("/tools/chat-with-pdf");

    expect(
      await screen.findByText(/Your OpenAI API key is required to use AI PDF Chat/i)
    ).toBeInTheDocument();

    const configLink = screen.getByRole("link", { name: /Configure OpenAI API Key/i });
    expect(configLink).toHaveAttribute("href", "/settings/ai");

    fireEvent.click(
      await screen.findByRole("button", { name: /service_agreement\.pdf/i })
    );
    await waitFor(() => {
      expect(api.getDocumentIndexStatus).toHaveBeenCalled();
    });

    expect(screen.getByRole("button", { name: /^Index PDF$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /New Chat/i })).toBeDisabled();
    expect(screen.getByLabelText(/Ask a question about this PDF/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Send/i })).toBeDisabled();

    // Navigating to AI Configuration opens AI Settings page
    fireEvent.click(configLink);
    expect(
      await screen.findByRole("heading", { name: /AI Provider & API Key Settings/i })
    ).toBeInTheDocument();
    unconfiguredRender.unmount();

    // When key is configured on backend but OpenAI rejects it, show clear update prompt
    api.getAiChatStatus.mockResolvedValueOnce(SAMPLE_STATUS);
    api.createChatSession.mockResolvedValueOnce({
      id: "sess-badkey",
      document_id: SAMPLE_PDF.id,
      document_filename: SAMPLE_PDF.original_filename,
      title: "New PDF Chat",
      message_count: 0,
      created_at: "2026-12-19T08:25:00Z",
      updated_at: "2026-12-19T08:25:00Z",
    });
    api.askChatQuestion.mockRejectedValueOnce(
      new Error("OpenAI rejected your configured API key. Verify or update your key in AI Configuration.")
    );

    renderWithRouter("/tools/chat-with-pdf");
    fireEvent.click(
      await screen.findByRole("button", { name: /service_agreement\.pdf/i })
    );
    await waitFor(() => {
      expect(api.getDocumentIndexStatus).toHaveBeenCalled();
    });

    const textarea = screen.getByLabelText(/Ask a question about this PDF/i);
    fireEvent.change(textarea, { target: { value: "Summarize this" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    expect(
      await screen.findByText(/OpenAI rejected your configured API key/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open AI Settings/i })).toHaveAttribute(
      "href",
      "/settings/ai"
    );
  });

  it("manages BYOK key status, visibility toggle, validation, save, update, removal, and zero browser secret storage", async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();

    api.getUserAiConfig.mockResolvedValueOnce({
      configured: false,
      provider: "openai",
      masked_key: null,
      encryption_ready: true,
      llm_model: "gpt-4o-mini",
      embedding_model: "text-embedding-3-small",
    });

    api.saveUserAiConfig
      .mockResolvedValueOnce({
        configured: true,
        provider: "openai",
        masked_key: "sk-...1111",
        encryption_ready: true,
        llm_model: "gpt-4o-mini",
        embedding_model: "text-embedding-3-small",
      })
      .mockResolvedValueOnce({
        configured: true,
        provider: "openai",
        masked_key: "sk-...9999",
        encryption_ready: true,
        llm_model: "gpt-4o-mini",
        embedding_model: "text-embedding-3-small",
      });

    api.deleteUserAiConfig.mockResolvedValueOnce({
      message: "OpenAI API key removed successfully.",
    });
    api.getUserAiConfig.mockResolvedValueOnce({
      configured: false,
      provider: "openai",
      masked_key: null,
      encryption_ready: true,
      llm_model: "gpt-4o-mini",
      embedding_model: "text-embedding-3-small",
    });

    renderWithRouter("/settings/ai");

    expect(await screen.findByText("Not Configured")).toBeInTheDocument();

    const input = screen.getByPlaceholderText("sk-...");
    expect(input).toHaveAttribute("type", "password");

    // Password visibility toggle
    fireEvent.click(screen.getByRole("button", { name: /Show API key/i }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: /Hide API key/i }));
    expect(input).toHaveAttribute("type", "password");

    // Invalid key shows validation error without calling API
    fireEvent.change(input, { target: { value: "invalid-key" } });
    fireEvent.click(screen.getByRole("button", { name: /Save API Key/i }));
    expect(
      await screen.findByText(/Enter a valid OpenAI API key starting with 'sk-'/i)
    ).toBeInTheDocument();
    expect(api.saveUserAiConfig).not.toHaveBeenCalled();

    // Save valid BYOK key -> clears input, displays masked key, stores nothing in localStorage/sessionStorage
    const secretFirst = "sk-test-frontend-secret-1111";
    fireEvent.change(input, { target: { value: secretFirst } });
    fireEvent.click(screen.getByRole("button", { name: /Save API Key/i }));

    await waitFor(() => {
      expect(api.saveUserAiConfig).toHaveBeenCalledWith(secretFirst);
    });
    expect(
      await screen.findByText(/Your OpenAI API key has been encrypted and saved/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Configured \(sk-\.\.\.1111\)/i)).toBeInTheDocument();
    expect(input).toHaveValue("");
    expect(JSON.stringify(window.localStorage)).not.toContain(secretFirst);
    expect(JSON.stringify(window.sessionStorage)).not.toContain(secretFirst);

    // Update existing key
    const secretSecond = "sk-test-frontend-rotated-9999";
    fireEvent.change(screen.getByLabelText(/Replace OpenAI API Key/i), {
      target: { value: secretSecond },
    });
    fireEvent.click(screen.getByRole("button", { name: /Update API Key/i }));

    await waitFor(() => {
      expect(api.saveUserAiConfig).toHaveBeenCalledWith(secretSecond);
    });
    expect(
      await screen.findByText(/Your OpenAI API key has been updated securely/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Configured \(sk-\.\.\.9999\)/i)).toBeInTheDocument();

    // Remove API key with confirmation
    fireEvent.click(screen.getByRole("button", { name: /Remove API Key/i }));
    expect(screen.getByText(/Remove stored API key\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm Remove/i }));

    await waitFor(() => {
      expect(api.deleteUserAiConfig).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(/Your OpenAI API key has been removed/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Not Configured")).toBeInTheDocument();
  });
});
