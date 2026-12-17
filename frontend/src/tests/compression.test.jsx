import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CompressPdfPage from "../pages/CompressPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  compressPdf: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_DOC = {
  id: "doc-101",
  original_filename: "brochure.pdf",
  file_size: 102400,
  mime_type: "application/pdf",
  page_count: 6,
  created_at: "2026-12-17T11:00:00Z",
  updated_at: "2026-12-17T11:00:00Z",
};

describe("Phase 6 Compress PDF Workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_DOC],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
  });

  it("renders Compress PDF page, allows selecting PDF, compression level, metadata cleanup, and handles loading/error/success/download", async () => {
    let rejectFirstCall;
    api.compressPdf
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirstCall = reject;
          })
      )
      .mockResolvedValueOnce({
        document_id: "comp-202",
        original_filename: "brochure.pdf",
        compressed_filename: "brochure_compressed.pdf",
        original_file_size: 102400,
        compressed_file_size: 51200,
        bytes_saved: 51200,
        percentage_reduction: 50,
        compression_level: "high",
        remove_metadata: true,
        processing_status: "compressed",
        message: "PDF compressed successfully.",
        document: {
          ...SAMPLE_DOC,
          id: "comp-202",
          original_filename: "brochure_compressed.pdf",
          file_size: 51200,
        },
      });
    api.downloadDocument.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter>
        <CompressPdfPage />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", { name: /^compress pdf$/i })
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /brochure\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /high compression/i }));
    fireEvent.click(screen.getByLabelText(/clean pdf metadata/i));

    const compressButton = screen.getByRole("button", { name: /^compress pdf$/i });
    fireEvent.click(compressButton);

    // Loading state active
    expect(
      await screen.findByRole("button", { name: /compressing pdf/i })
    ).toBeDisabled();

    // Error state
    rejectFirstCall({ message: "Encrypted PDF cannot be compressed." });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Encrypted PDF cannot be compressed."
      );
    });

    // Retry and succeed
    fireEvent.click(screen.getByRole("button", { name: /^compress pdf$/i }));

    await waitFor(() => {
      expect(api.compressPdf).toHaveBeenLastCalledWith({
        document_id: "doc-101",
        compression_level: "high",
        remove_metadata: true,
      });
      expect(screen.getByText("brochure_compressed.pdf")).toBeInTheDocument();
      expect(screen.getByText("100.0 KB")).toBeInTheDocument();
      expect(screen.getAllByText("50.0 KB")).toHaveLength(2);
      expect(screen.getByText("50%")).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /download compressed pdf/i })
    );
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "comp-202",
        "brochure_compressed.pdf"
      );
    });
  });
});
