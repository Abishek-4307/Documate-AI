import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MergePdfPage from "../pages/MergePdfPage";
import OrganizePdfPage from "../pages/OrganizePdfPage";
import PageNumbersPage from "../pages/PageNumbersPage";
import RemovePagesPage from "../pages/RemovePagesPage";
import RotatePdfPage from "../pages/RotatePdfPage";
import SplitPdfPage from "../pages/SplitPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  downloadDocument: vi.fn(),
  mergePdfs: vi.fn(),
  splitPdf: vi.fn(),
  organizePdf: vi.fn(),
  rotatePdf: vi.fn(),
  extractPdfPages: vi.fn(),
  removePdfPages: vi.fn(),
  addPdfPageNumbers: vi.fn(),
}));

const DOC_A = {
  id: "doc-a",
  original_filename: "alpha.pdf",
  file_size: 2048,
  mime_type: "application/pdf",
  page_count: 3,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:00:00Z",
};

const DOC_B = {
  id: "doc-b",
  original_filename: "beta.pdf",
  file_size: 4096,
  mime_type: "application/pdf",
  page_count: 2,
  created_at: "2026-12-17T10:05:00Z",
  updated_at: "2026-12-17T10:05:00Z",
};

describe("Phase 5 PDF Organization UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listDocuments.mockResolvedValue({
      items: [DOC_A, DOC_B],
      total: 2,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
  });

  it("handles Merge PDF selection, reordering, success, and API error", async () => {
    api.mergePdfs
      .mockRejectedValueOnce({ message: "Merge service error" })
      .mockResolvedValueOnce({
        id: "merged-1",
        original_filename: "merged_document.pdf",
        file_size: 6144,
        mime_type: "application/pdf",
        page_count: 5,
        created_at: "2026-12-17T10:10:00Z",
        updated_at: "2026-12-17T10:10:00Z",
      });

    render(
      <MemoryRouter>
        <MergePdfPage />
      </MemoryRouter>
    );

    const docAButton = await screen.findByRole("button", { name: /alpha\.pdf/i });
    const docBButton = screen.getByRole("button", { name: /beta\.pdf/i });

    fireEvent.click(docAButton);
    fireEvent.click(docBButton);

    // Move beta.pdf up so order becomes [doc-b, doc-a]
    fireEvent.click(screen.getByRole("button", { name: /move beta\.pdf up/i }));

    const mergeBtn = screen.getByRole("button", { name: /merge 2 pdfs/i });
    fireEvent.click(mergeBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Merge service error");
    });

    fireEvent.click(mergeBtn);

    await waitFor(() => {
      expect(api.mergePdfs).toHaveBeenLastCalledWith({
        document_ids: ["doc-b", "doc-a"],
        output_filename: "merged_document.pdf",
      });
      expect(screen.getByText(/pdfs merged successfully/i)).toBeInTheDocument();
    });
  });

  it("handles Split PDF every-page mode and displays generated PDFs", async () => {
    api.splitPdf.mockResolvedValueOnce({
      created_count: 3,
      documents: [
        { ...DOC_A, id: "s1", original_filename: "alpha_page_1.pdf", page_count: 1 },
        { ...DOC_A, id: "s2", original_filename: "alpha_page_2.pdf", page_count: 1 },
        { ...DOC_A, id: "s3", original_filename: "alpha_page_3.pdf", page_count: 1 },
      ],
    });

    render(
      <MemoryRouter>
        <SplitPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /alpha\.pdf/i }));
    fireEvent.click(screen.getByLabelText(/split every page/i));
    fireEvent.click(screen.getByRole("button", { name: /^split pdf$/i }));

    await waitFor(() => {
      expect(api.splitPdf).toHaveBeenCalledWith({
        document_id: "doc-a",
        mode: "every_page",
        ranges: null,
      });
      expect(screen.getByText(/3 pdfs generated/i)).toBeInTheDocument();
      expect(screen.getByText("alpha_page_1.pdf")).toBeInTheDocument();
    });
  });

  it("reorders pages in Organize PDF and prevents removing all pages in Remove Pages", async () => {
    api.organizePdf.mockResolvedValueOnce({
      ...DOC_A,
      id: "org-1",
      original_filename: "alpha_organized.pdf",
    });

    const { unmount } = render(
      <MemoryRouter>
        <OrganizePdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /alpha\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /move page 2 earlier/i }));
    fireEvent.click(screen.getByRole("button", { name: /save reordered pdf/i }));

    await waitFor(() => {
      expect(api.organizePdf).toHaveBeenCalledWith({
        document_id: "doc-a",
        page_order: [2, 1, 3],
      });
    });
    unmount();

    // Remove Pages: selecting all 3 pages blocks submission
    render(
      <MemoryRouter>
        <RemovePagesPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /alpha\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /p\.1/i }));
    fireEvent.click(screen.getByRole("button", { name: /p\.2/i }));
    fireEvent.click(screen.getByRole("button", { name: /p\.3/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/cannot remove all pages/i);
    expect(
      screen.getByRole("button", { name: /remove selected pages/i })
    ).toBeDisabled();
  });

  it("submits Rotate PDF and Page Numbers configurations", async () => {
    api.rotatePdf.mockResolvedValueOnce({
      ...DOC_A,
      id: "rot-1",
      original_filename: "alpha_rotated_180.pdf",
    });

    const { unmount } = render(
      <MemoryRouter>
        <RotatePdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /alpha\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /180°/i }));
    fireEvent.click(screen.getByRole("button", { name: /apply rotation/i }));

    await waitFor(() => {
      expect(api.rotatePdf).toHaveBeenCalledWith({
        document_id: "doc-a",
        rotation: 180,
        apply_to_all: true,
        pages: null,
      });
    });
    unmount();

    api.addPdfPageNumbers.mockResolvedValueOnce({
      ...DOC_A,
      id: "num-1",
      original_filename: "alpha_numbered.pdf",
    });

    render(
      <MemoryRouter>
        <PageNumbersPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /alpha\.pdf/i }));
    fireEvent.change(screen.getByLabelText(/starting number/i), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: /top right/i }));
    fireEvent.click(screen.getByRole("button", { name: /^add page numbers$/i }));

    await waitFor(() => {
      expect(api.addPdfPageNumbers).toHaveBeenCalledWith({
        document_id: "doc-a",
        start_number: 5,
        placement: "top_right",
        font_size: 12,
      });
    });
  });
});
