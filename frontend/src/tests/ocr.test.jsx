import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import ImageToTextPage from "../pages/ImageToTextPage";
import OcrPdfPage from "../pages/OcrPdfPage";
import SearchablePdfPage from "../pages/SearchablePdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getOcrCapabilities: vi.fn(),
  ocrStoredPdf: vi.fn(),
  ocrUploadedPdf: vi.fn(),
  generateSearchablePdf: vi.fn(),
  ocrImageFile: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-ocr-101",
  original_filename: "scanned_invoice.pdf",
  file_size: 256000,
  mime_type: "application/pdf",
  page_count: 2,
  created_at: "2026-12-19T07:00:00Z",
  updated_at: "2026-12-19T07:00:00Z",
};

const SAMPLE_CAPS = {
  ocr_available: true,
  primary_engine: "rapidocr",
  rapidocr_available: true,
  tesseract_available: false,
  supports_combined_languages: false,
  available_languages: [
    { code: "eng", label: "English", installed: true, engines: ["rapidocr"] },
  ],
  planned_languages: [
    { code: "eng", label: "English", installed: true, engines: ["rapidocr"] },
    { code: "hin", label: "Hindi", installed: false, engines: [] },
    { code: "tam", label: "Tamil", installed: false, engines: [] },
  ],
  supported_image_formats: ["png", "jpg", "jpeg", "tiff", "tif", "bmp", "webp"],
  max_upload_size_mb: 25,
  max_pdf_pages: 500,
  max_image_dimension: 10000,
  max_image_pixels: 40000000,
  default_dpi: 200,
  max_dpi: 300,
  notes: ["RapidOCR (CPU ONNX Runtime) is active for English ('eng')."],
};

describe("Phase 10 Frontend OCR & Document Scanning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      email: "ocr@documate.ai",
      full_name: "OCR User",
      is_active: true,
    });
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_PDF],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getOcrCapabilities.mockResolvedValue(SAMPLE_CAPS);
    api.downloadDocument.mockResolvedValue(undefined);

    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:ocr-text");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:ocr-text");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("wires OCR PDF, Searchable PDF, and Image to Text in AllToolsPage while keeping security routes and auth protection", async () => {
    render(
      <MemoryRouter>
        <AllToolsPage />
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: /^ocr pdf/i })).toHaveAttribute(
      "href",
      "/tools/ocr-pdf"
    );
    expect(screen.getByRole("link", { name: /searchable pdf/i })).toHaveAttribute(
      "href",
      "/tools/searchable-pdf"
    );
    expect(screen.getByRole("link", { name: /image to text/i })).toHaveAttribute(
      "href",
      "/tools/image-to-text"
    );
    expect(screen.getByRole("link", { name: /protect pdf/i })).toHaveAttribute(
      "href",
      "/tools/protect-pdf"
    );
    expect(screen.getByRole("link", { name: /sign pdf/i })).toHaveAttribute(
      "href",
      "/tools/sign-pdf"
    );

    api.getCurrentUser.mockRejectedValueOnce({ status: 401, message: "Unauthorized" });
    render(
      <MemoryRouter initialEntries={["/tools/ocr-pdf"]}>
        <AuthProvider>
          <Routes>
            <Route
              path="/tools/ocr-pdf"
              element={
                <ProtectedRoute>
                  <OcrPdfPage />
                </ProtectedRoute>
              }
            />
            <Route path="/login" element={<div>Login Gate</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Login Gate")).toBeInTheDocument();
  });

  it("runs OCR PDF workflow: selects document, configures language & options, handles errors, displays page results, copies, and downloads .txt", async () => {
    api.ocrStoredPdf
      .mockRejectedValueOnce({ status: 400, message: "Encrypted PDFs must be unlocked before OCR." })
      .mockResolvedValueOnce({
        document_id: "doc-ocr-101",
        original_filename: "scanned_invoice.pdf",
        language: "eng",
        engine_used: "rapidocr",
        total_pages: 2,
        pages_processed: 2,
        ocr_pages_count: 1,
        digital_pages_count: 1,
        empty_pages_count: 0,
        full_text: "--- Page 1 ---\nScanned Header\n\n--- Page 2 ---\nDigital Footer",
        pages: [
          {
            page_number: 1,
            source: "ocr",
            ocr_applied: true,
            text: "Scanned Header",
            character_count: 14,
            line_count: 1,
            average_confidence: 0.96,
          },
          {
            page_number: 2,
            source: "digital_text",
            ocr_applied: false,
            text: "Digital Footer",
            character_count: 14,
            line_count: 1,
            average_confidence: null,
          },
        ],
        processing_time_ms: 420,
      });

    render(
      <MemoryRouter>
        <OcrPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /scanned_invoice\.pdf/i })
    );

    await waitFor(() => {
      expect(api.getOcrCapabilities).toHaveBeenCalled();
    });

    const langSelect = screen.getByLabelText(/ocr language/i);
    expect(langSelect).toHaveValue("eng");
    expect(
      screen.getByRole("option", { name: /hindi \(hin\).*not installed/i })
    ).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/force full ocr/i));
    fireEvent.change(screen.getByLabelText(/page ranges/i), {
      target: { value: "1-2" },
    });

    // First attempt returns error
    fireEvent.click(screen.getByRole("button", { name: /extract text \(ocr\)/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Encrypted PDFs must be unlocked before OCR."
      );
    });

    // Second attempt succeeds
    fireEvent.click(screen.getByRole("button", { name: /extract text \(ocr\)/i }));

    await waitFor(() => {
      expect(api.ocrStoredPdf).toHaveBeenLastCalledWith({
        document_id: "doc-ocr-101",
        language: "eng",
        force_ocr: true,
        dpi: 200,
        preprocess: true,
        deskew: false,
        enhance_contrast: false,
        denoise: false,
        page_ranges: "1-2",
      });
    });

    expect(screen.getByText("Page 1")).toBeInTheDocument();
    expect(screen.getByText("Scanned Header")).toBeInTheDocument();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByText("Digital Footer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /copy all text/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "--- Page 1 ---\nScanned Header\n\n--- Page 2 ---\nDigital Footer"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /download \.txt/i }));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("generates a Searchable PDF, shows loading/completion stats, handles errors, and downloads via downloadDocument", async () => {
    let rejectFirst;
    api.generateSearchablePdf
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockResolvedValueOnce({
        document_id: "search-out-202",
        original_filename: "scanned_invoice.pdf",
        searchable_filename: "scanned_invoice_searchable.pdf",
        language: "eng",
        engine_used: "rapidocr",
        total_pages: 2,
        pages_ocr_applied: 2,
        pages_preserved_digital: 0,
        extracted_chars_added: 320,
        page_count: 2,
        file_size: 270000,
        processing_time_ms: 810,
        message: "Generated searchable PDF with OCR applied to 2 page(s).",
        document: {
          ...SAMPLE_PDF,
          id: "search-out-202",
          original_filename: "scanned_invoice_searchable.pdf",
          file_size: 270000,
        },
      });

    render(
      <MemoryRouter>
        <SearchablePdfPage />
      </MemoryRouter>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /scanned_invoice\.pdf/i })
    );
    fireEvent.change(screen.getByLabelText(/output filename/i), {
      target: { value: "scanned_invoice_searchable.pdf" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /^generate searchable pdf$/i })
    );
    expect(
      await screen.findByRole("button", { name: /generating searchable pdf/i })
    ).toBeDisabled();

    rejectFirst({ message: "Failed to generate searchable PDF." });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to generate searchable PDF."
      );
    });

    fireEvent.click(
      screen.getByRole("button", { name: /^generate searchable pdf$/i })
    );

    await waitFor(() => {
      expect(api.generateSearchablePdf).toHaveBeenLastCalledWith({
        document_id: "doc-ocr-101",
        language: "eng",
        force_ocr: false,
        dpi: 200,
        preprocess: true,
        deskew: false,
        enhance_contrast: false,
        denoise: false,
        output_filename: "scanned_invoice_searchable.pdf",
      });
    });

    expect(screen.getByText("320 chars")).toBeInTheDocument();
    expect(
      screen.getByText("scanned_invoice_searchable.pdf")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "search-out-202",
        "scanned_invoice_searchable.pdf"
      );
    });
  });

  it("validates Image to Text uploads, submits multipart FormData, copies output, and handles errors", async () => {
    api.ocrImageFile
      .mockRejectedValueOnce({ status: 400, message: "Uploaded file is corrupted." })
      .mockResolvedValueOnce({
        filename: "receipt.webp",
        image_format: "WEBP",
        width: 800,
        height: 400,
        language: "eng",
        engine_used: "rapidocr",
        text: "Total Balance $128.50",
        line_count: 1,
        average_confidence: 0.94,
        lines: [{ text: "Total Balance $128.50", confidence: 0.94 }],
        processing_time_ms: 190,
      });

    const { container } = render(
      <MemoryRouter>
        <ImageToTextPage />
      </MemoryRouter>
    );

    const fileInput = container.querySelector('input[type="file"]');
    const badFile = new File(["plain"], "doc.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/unsupported format/i);

    const webpFile = new File(["RIFFWEBP"], "receipt.webp", {
      type: "image/webp",
    });
    fireEvent.change(fileInput, { target: { files: [webpFile] } });
    expect(await screen.findByText("receipt.webp")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/contrast enhancement/i));
    fireEvent.click(screen.getByRole("button", { name: /^extract text$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Uploaded file is corrupted."
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^extract text$/i }));
    await waitFor(() => {
      expect(api.ocrImageFile).toHaveBeenCalledTimes(2);
    });

    const formData = api.ocrImageFile.mock.calls[1][0];
    expect(formData).toBeInstanceOf(FormData);
    expect(formData.get("file")).toBe(webpFile);
    expect(formData.get("language")).toBe("eng");
    expect(formData.get("enhance_contrast")).toBe("true");

    expect(screen.getByLabelText(/extracted ocr text/i)).toHaveValue(
      "Total Balance $128.50"
    );

    fireEvent.click(screen.getByRole("button", { name: /copy text/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "Total Balance $128.50"
      );
    });
  });
});
