import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as pdfjsLib from "pdfjs-dist";

const mockPdfState = vi.hoisted(() => ({
  getDocumentMock: vi.fn(),
  textLayerRenderMock: vi.fn(),
  textLayerCancelMock: vi.fn(),
  getPageMock: vi.fn(),
  destroyMock: vi.fn(),
}));

vi.mock("pdfjs-dist", async (importOriginal) => {
  const actual = await importOriginal();

  class MockTextLayer {
    constructor({ container, viewport }) {
      this.container = container;
      this.viewport = viewport;
    }

    async render() {
      mockPdfState.textLayerRenderMock(this.viewport);
      const span = document.createElement("span");
      span.textContent = "Extracted PDF Layer Line";
      this.container.appendChild(span);
    }

    cancel() {
      mockPdfState.textLayerCancelMock();
    }
  }

  return {
    ...actual,
    getDocument: mockPdfState.getDocumentMock,
    TextLayer: MockTextLayer,
  };
});

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  getEditingDocumentMetadata: vi.fn(),
  getEditingPagePreview: vi.fn(),
  getEditingFonts: vi.fn(),
  getDocumentPdfBytes: vi.fn(),
  applyPdfEdits: vi.fn(),
  downloadDocument: vi.fn(),
}));

import PdfJsPageRenderer from "../components/PdfJsPageRenderer";
import EditPdfPage from "../pages/EditPdfPage";
import * as api from "../services/api";
import {
  ensurePdfJsWorker,
  loadPdfDocument,
  PdfRenderError,
} from "../services/pdfjsClient";

const FAKE_PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

function createFakePdfDocument(numPages = 3) {
  mockPdfState.getPageMock.mockImplementation(async (pageNumber) => ({
    pageNumber,
    rotate: 0,
    getViewport: ({ scale }) => ({
      width: 600 * scale,
      height: 800 * scale,
      scale,
    }),
    render: () => ({
      promise: Promise.resolve(),
      cancel: vi.fn(),
    }),
    getTextContent: async () => ({
      items: [{ str: `Page ${pageNumber} sample text` }],
    }),
  }));

  return {
    numPages,
    getPage: mockPdfState.getPageMock,
    destroy: mockPdfState.destroyMock,
  };
}

describe("PDF.js Rendering Foundation (Step 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
    });
  });

  it("initializes PDF.js worker and validates PDF inputs safely", async () => {
    ensurePdfJsWorker();
    expect(typeof pdfjsLib.GlobalWorkerOptions.workerSrc).toBe("string");
    expect(pdfjsLib.GlobalWorkerOptions.workerSrc.length).toBeGreaterThan(0);

    await expect(loadPdfDocument(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /not a valid PDF document/i
    );

    const encErr = new Error("Password required");
    encErr.name = "PasswordException";
    mockPdfState.getDocumentMock.mockReturnValueOnce({
      promise: Promise.reject(encErr),
    });
    await expect(loadPdfDocument(FAKE_PDF_BYTES)).rejects.toMatchObject({
      name: "PdfRenderError",
      code: "ENCRYPTED_PDF",
    });
  });

  it("loads PDF lazily one page at a time, navigates pages, zooms, and initializes text layer", async () => {
    const fakeDoc = createFakePdfDocument(3);
    mockPdfState.getDocumentMock.mockReturnValue({
      promise: Promise.resolve(fakeDoc),
    });

    render(<PdfJsPageRenderer pdfBytes={FAKE_PDF_BYTES} enableTextLayer />);

    await waitFor(() => {
      expect(mockPdfState.getPageMock).toHaveBeenCalledWith(1);
    });
    // Never renders all pages simultaneously
    expect(mockPdfState.getPageMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pdfjs-page-indicator")).toHaveTextContent("Page 1 of 3");

    await waitFor(() => {
      expect(mockPdfState.textLayerRenderMock).toHaveBeenCalled();
    });
    const textLayer = screen.getByTestId("pdfjs-text-layer");
    expect(textLayer).toHaveTextContent("Extracted PDF Layer Line");
    expect(textLayer.style.getPropertyValue("--total-scale-factor")).not.toBe("");

    // Navigate to Page 2
    fireEvent.click(screen.getByRole("button", { name: /PDF\.js Next page/i }));
    await waitFor(() => {
      expect(mockPdfState.getPageMock).toHaveBeenCalledWith(2);
    });
    expect(screen.getByTestId("pdfjs-page-indicator")).toHaveTextContent("Page 2 of 3");

    // Navigate back to Page 1
    fireEvent.click(screen.getByRole("button", { name: /PDF\.js Previous page/i }));
    await waitFor(() => {
      expect(screen.getByTestId("pdfjs-page-indicator")).toHaveTextContent("Page 1 of 3");
    });

    // Zoom in -> Fit -> Zoom out
    fireEvent.click(screen.getByRole("button", { name: /PDF\.js Zoom in/i }));
    expect(screen.getByTestId("pdfjs-zoom-level")).toHaveTextContent("125%");
    fireEvent.click(screen.getByRole("button", { name: /PDF\.js Fit page/i }));
    expect(screen.getByTestId("pdfjs-zoom-level")).toHaveTextContent("100%");
    fireEvent.click(screen.getByRole("button", { name: /PDF\.js Zoom out/i }));
    expect(screen.getByTestId("pdfjs-zoom-level")).toHaveTextContent("75%");
  });

  it("displays safe error state when PDF rendering or loading fails", async () => {
    const badPdfErr = new PdfRenderError("The PDF file is invalid or corrupted.", "INVALID_PDF");
    mockPdfState.getDocumentMock.mockReturnValueOnce({
      promise: Promise.reject(badPdfErr),
    });

    render(<PdfJsPageRenderer pdfBytes={FAKE_PDF_BYTES} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The PDF file is invalid or corrupted."
    );
  });
});

describe("EditPdfPage Rich-Text Controls & PDF.js Toggle (Step 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
    });
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:page-preview");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:page-preview");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }

    api.listDocuments.mockResolvedValue({
      items: [
        {
          id: "doc-rich-1",
          original_filename: "rich_sample.pdf",
          file_size: 102400,
          page_count: 1,
          created_at: "2026-12-25T10:00:00Z",
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingFonts.mockResolvedValue({
      default_family: "liberation_sans",
      families: [
        { family_id: "liberation_sans", display_name: "Liberation Sans", available: true },
        { family_id: "liberation_serif", display_name: "Liberation Serif", available: true },
        { family_id: "liberation_mono", display_name: "Liberation Mono", available: true },
        { family_id: "noto_sans", display_name: "Noto Sans", available: true },
      ],
      host_fallback_scripts: [],
      rtl_supported: false,
    });
    api.getEditingDocumentMetadata.mockResolvedValue({
      document_id: "doc-rich-1",
      original_filename: "rich_sample.pdf",
      page_count: 1,
      pages: [{ page_number: 1, width_pt: 595, height_pt: 842, rotation: 0 }],
    });
    api.getEditingPagePreview.mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })
    );
    api.getDocumentPdfBytes.mockResolvedValue(FAKE_PDF_BYTES.buffer);
    api.applyPdfEdits.mockResolvedValue({
      document_id: "out-rich-2",
      original_filename: "rich_sample.pdf",
      edited_filename: "rich_sample_edited.pdf",
      original_file_size: 102400,
      edited_file_size: 108000,
      page_count: 1,
      operations_applied: 1,
      message: "Applied 1 operation.",
      document: { id: "out-rich-2", original_filename: "rich_sample_edited.pdf" },
    });
    mockPdfState.getDocumentMock.mockReturnValue({
      promise: Promise.resolve(createFakePdfDocument(1)),
    });
  });

  it("submits font family, bold, italic, underline, line spacing, and allows switching to PDF.js Text View", async () => {
    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("rich_sample.pdf");
    fireEvent.click(screen.getByText("rich_sample.pdf"));
    expect(await screen.findByAltText("PDF Page 1 preview")).toBeInTheDocument();

    const stage = screen.getByTestId("pdf-editor-stage");
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 595,
      height: 842,
      right: 595,
      bottom: 842,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.change(screen.getByLabelText(/Font Family/i), {
      target: { value: "liberation_serif" },
    });
    fireEvent.change(screen.getByLabelText(/Line Spacing/i), {
      target: { value: "1.75" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Bold$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Italic$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Underline$/i }));
    fireEvent.change(screen.getByLabelText(/Text Alignment/i), {
      target: { value: "center" },
    });
    fireEvent.change(screen.getByLabelText(/Text Content/i), {
      target: { value: "Styled Multi\nLine Heading" },
    });

    fireEvent.pointerDown(stage, {
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: 119,
      clientY: 168.4,
    });

    fireEvent.click(screen.getByRole("button", { name: /Save Edited PDF/i }));
    await waitFor(() => {
      expect(api.applyPdfEdits).toHaveBeenCalledTimes(1);
    });

    const sentOp = api.applyPdfEdits.mock.calls[0][0].operations[0];
    expect(sentOp).toMatchObject({
      type: "text",
      text: "Styled Multi\nLine Heading",
      font_family: "liberation_serif",
      bold: true,
      italic: true,
      underline: true,
      align: "center",
      line_spacing: 1.75,
    });

    // Switch to PDF.js Text Layer preview
    fireEvent.click(screen.getByRole("button", { name: /Standard View/i }));
    await waitFor(() => {
      expect(api.getDocumentPdfBytes).toHaveBeenCalledWith("doc-rich-1");
    });
    expect(await screen.findByTestId("pdfjs-renderer-root")).toBeInTheDocument();
  });
});
