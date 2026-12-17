import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MyDocumentsPage from "../pages/MyDocumentsPage";
import UploadPdfPage from "../pages/UploadPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  listDocuments: vi.fn(),
  getDocumentDetails: vi.fn(),
  downloadDocument: vi.fn(),
  deleteDocument: vi.fn(),
}));

describe("Phase 4 Document Upload & Management UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Upload PDF interface, accepts valid PDF, and rejects invalid files", () => {
    const { container } = render(
      <MemoryRouter>
        <UploadPdfPage />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", { name: /upload pdf documents/i })
    ).toBeInTheDocument();

    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();

    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/unsupported format/i);

    const validPdf = new File(["%PDF-1.4\n%test"], "sample.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [validPdf] } });
    expect(screen.getByText(/1\. sample\.pdf/i)).toBeInTheDocument();
  });

  it("displays upload progress and success result during PDF upload", async () => {
    let resolveUpload;
    api.uploadSinglePdf.mockImplementation(
      (_file, onProgress) =>
        new Promise((resolve) => {
          onProgress(65);
          resolveUpload = resolve;
        })
    );

    const { container } = render(
      <MemoryRouter>
        <UploadPdfPage />
      </MemoryRouter>
    );

    const fileInput = container.querySelector('input[type="file"]');
    const validPdf = new File(["%PDF-1.4\n%test"], "report.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [validPdf] } });

    const uploadButton = screen.getByRole("button", { name: /^upload pdf$/i });
    fireEvent.click(uploadButton);

    const progressBar = await screen.findByRole("progressbar");
    expect(progressBar).toHaveAttribute("aria-valuenow", "65");
    expect(screen.getByText("65%")).toBeInTheDocument();

    resolveUpload({
      id: "doc-1",
      original_filename: "report.pdf",
      file_size: 2048,
      mime_type: "application/pdf",
      page_count: 4,
      created_at: "2026-12-16T10:00:00Z",
      updated_at: "2026-12-16T10:00:00Z",
    });

    await waitFor(() => {
      expect(screen.getByText(/upload results/i)).toBeInTheDocument();
      expect(screen.getByText(/saved \(4 pages\)/i)).toBeInTheDocument();
    });
  });

  it("renders loading, empty, and error states on My Documents page", async () => {
    // Loading -> Empty
    api.listDocuments.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });

    render(
      <MemoryRouter>
        <MyDocumentsPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/loading your documents/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByText(/you haven't uploaded any pdfs yet/i)
      ).toBeInTheDocument();
    });

    // Error state
    api.listDocuments.mockRejectedValueOnce({ message: "Server unreachable" });
    const { unmount } = render(
      <MemoryRouter>
        <MyDocumentsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/unable to load documents/i)).toBeInTheDocument();
      expect(screen.getByText(/server unreachable/i)).toBeInTheDocument();
    });
    unmount();
  });

  it("renders document list and triggers download and delete actions", async () => {
    const sampleDoc = {
      id: "doc-123",
      original_filename: "invoice.pdf",
      file_size: 4096,
      mime_type: "application/pdf",
      page_count: 2,
      created_at: "2026-12-16T10:00:00Z",
      updated_at: "2026-12-16T10:00:00Z",
    };

    api.listDocuments
      .mockResolvedValueOnce({
        items: [sampleDoc],
        total: 1,
        page: 1,
        page_size: 10,
        total_pages: 1,
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        page_size: 10,
        total_pages: 1,
      });

    api.downloadDocument.mockResolvedValueOnce(undefined);
    api.deleteDocument.mockResolvedValueOnce({ message: "Document deleted." });

    render(
      <MemoryRouter>
        <MyDocumentsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("invoice.pdf")).toBeInTheDocument();
      expect(screen.getByText(/2 pages/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /download invoice\.pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith("doc-123", "invoice.pdf");
    });

    fireEvent.click(screen.getByRole("button", { name: /delete invoice\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /^confirm$/i }));

    await waitFor(() => {
      expect(api.deleteDocument).toHaveBeenCalledWith("doc-123");
    });
  });
});
