import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConvertPdfPage from "../pages/ConvertPdfPage";
import ConvertToPdfPage from "../pages/ConvertToPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  convertDocument: vi.fn(),
  convertUploadedToPdf: vi.fn(),
  getConversionCapabilities: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_PDF_DOC = {
  id: "doc-301",
  original_filename: "quarterly_report.pdf",
  file_size: 204800,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-17T12:00:00Z",
  updated_at: "2026-12-17T12:00:00Z",
};

describe("Phase 7 Conversion Workspaces", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_PDF_DOC],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getConversionCapabilities.mockResolvedValue({
      libreoffice_available: false,
      office_to_pdf_supported: false,
    });
  });

  it("renders ConvertPdfPage, handles options, loading/error states, conversion result, and download", async () => {
    let rejectFirst;
    api.convertDocument
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockResolvedValueOnce({
        document_id: "out-501",
        original_filename: "quarterly_report.pdf",
        converted_filename: "quarterly_report_jpg_images.zip",
        source_format: "pdf",
        output_format: "zip",
        mime_type: "application/zip",
        original_file_size: 204800,
        converted_file_size: 312000,
        page_count: 4,
        conversion_status: "completed",
        message: "Rendered 4 PDF pages into JPG images packaged as a ZIP archive.",
        document: {
          ...SAMPLE_PDF_DOC,
          id: "out-501",
          original_filename: "quarterly_report_jpg_images.zip",
          mime_type: "application/zip",
        },
      });

    render(
      <MemoryRouter>
        <ConvertPdfPage initialType="pdf_to_word" />
      </MemoryRouter>
    );

    await screen.findByText("quarterly_report.pdf");
    fireEvent.click(screen.getByText("quarterly_report.pdf"));

    // Switch output target to PDF -> JPG to expose DPI and JPEG quality controls
    fireEvent.click(
      screen.getByRole("button", { name: /JPG Images \(\.jpg \/ \.zip\)/i })
    );

    fireEvent.change(screen.getByLabelText(/Image Resolution \(DPI\)/i), {
      target: { value: "300" },
    });
    fireEvent.change(screen.getByLabelText(/JPEG Quality/i), {
      target: { value: "90" },
    });
    fireEvent.change(screen.getByLabelText(/Output Filename/i), {
      target: { value: "custom_slides" },
    });

    const convertBtn = screen.getByRole("button", {
      name: /Convert to JPG Images/i,
    });
    fireEvent.click(convertBtn);

    expect(
      screen.getByText(/Converting to JPG Images/i)
    ).toBeInTheDocument();

    rejectFirst(new Error("Conversion timed out"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Conversion timed out"
    );

    // Retry and verify success + payload + download trigger
    fireEvent.click(
      screen.getByRole("button", { name: /Convert to JPG Images/i })
    );

    await waitFor(() => {
      expect(api.convertDocument).toHaveBeenLastCalledWith({
        document_id: "doc-301",
        conversion_type: "pdf_to_jpg",
        settings: {
          dpi: 300,
          image_quality: 90,
          output_filename: "custom_slides",
        },
      });
    });

    expect(await screen.findByText("Conversion Complete")).toBeInTheDocument();
    expect(
      screen.getByText("quarterly_report_jpg_images.zip")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download ZIP/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "out-501",
        "quarterly_report_jpg_images.zip"
      );
    });
  });

  it("renders ConvertToPdfPage, shows LibreOffice availability warning, validates uploads, converts images, and triggers download", async () => {
    api.convertUploadedToPdf.mockResolvedValue({
      document_id: "pdf-out-901",
      original_filename: "2 image files",
      converted_filename: "receipt_bundle.pdf",
      source_format: "jpg",
      output_format: "pdf",
      mime_type: "application/pdf",
      original_file_size: 4096,
      converted_file_size: 6144,
      page_count: 2,
      conversion_status: "completed",
      message: "Converted 2 JPG image(s) into a 2-page PDF.",
      document: {
        ...SAMPLE_PDF_DOC,
        id: "pdf-out-901",
        original_filename: "receipt_bundle.pdf",
      },
    });

    const { container } = render(
      <MemoryRouter>
        <ConvertToPdfPage initialType="word_to_pdf" />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(
        /LibreOffice is not detected on this backend server/i
      )
    ).toBeInTheDocument();

    // Switch to JPG to PDF and test invalid + valid file selection
    fireEvent.click(
      screen.getByRole("button", { name: /JPG Images \(\.jpg \/ \.jpeg\)/i })
    );

    const fileInput = container.querySelector('input[type="file"]');
    const badFile = new File(["plain text"], "notes.txt", {
      type: "text/plain",
    });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByText(/unsupported format/i)).toBeInTheDocument();

    const jpg1 = new File([new Uint8Array([0xff, 0xd8, 0xff])], "page1.jpg", {
      type: "image/jpeg",
    });
    const jpg2 = new File([new Uint8Array([0xff, 0xd8, 0xff])], "page2.jpg", {
      type: "image/jpeg",
    });
    fireEvent.change(fileInput, { target: { files: [jpg1, jpg2] } });

    expect(await screen.findByText(/1\. page1\.jpg/)).toBeInTheDocument();
    expect(screen.getByText(/2\. page2\.jpg/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Output Filename/i), {
      target: { value: "receipt_bundle" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Convert to PDF$/i }));

    await waitFor(() => {
      expect(api.convertUploadedToPdf).toHaveBeenCalledTimes(1);
    });
    const [callArgs] = api.convertUploadedToPdf.mock.calls[0];
    expect(callArgs.conversionType).toBe("jpg_to_pdf");
    expect(callArgs.outputFilename).toBe("receipt_bundle");
    expect(callArgs.files).toHaveLength(2);

    expect(
      await screen.findByText("PDF Created Successfully")
    ).toBeInTheDocument();
    expect(screen.getByText("receipt_bundle.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download PDF/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "pdf-out-901",
        "receipt_bundle.pdf"
      );
    });
  });
});
