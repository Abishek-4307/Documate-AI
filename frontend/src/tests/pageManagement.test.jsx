import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPdfState = vi.hoisted(() => ({
  getDocumentMock: vi.fn(),
  getPageMock: vi.fn(),
  destroyMock: vi.fn(),
}));

vi.mock("pdfjs-dist", async (importOriginal) => {
  const actual = await importOriginal();

  class MockTextLayer {
    constructor({ container, textContentSource }) {
      this.container = container;
      this.textContentSource = textContentSource;
    }

    async render() {
      const items = this.textContentSource?.items || [];
      items.forEach((it) => {
        const span = document.createElement("span");
        span.textContent = it.str;
        this.container.appendChild(span);
      });
    }

    cancel() {}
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
  getEditingPageText: vi.fn(),
  resolveEditingTextTarget: vi.fn(),
  replaceExistingPdfText: vi.fn(),
  getEditingPageImages: vi.fn(),
  getEditingImagePreviewBlob: vi.fn(),
  resolveEditingImageTarget: vi.fn(),
  addPdfImage: vi.fn(),
  movePdfImage: vi.fn(),
  resizePdfImage: vi.fn(),
  cropPdfImage: vi.fn(),
  rotatePdfImage: vi.fn(),
  replacePdfImage: vi.fn(),
  deletePdfImage: vi.fn(),
  getPageManagementInfo: vi.fn(),
  insertBlankPdfPages: vi.fn(),
  insertPagesFromAnotherPdf: vi.fn(),
  deleteManagedPdfPages: vi.fn(),
  reorderManagedPdfPages: vi.fn(),
  rotateManagedPdfPages: vi.fn(),
  duplicateManagedPdfPages: vi.fn(),
  extractManagedPdfPages: vi.fn(),
  splitManagedPdfDocument: vi.fn(),
  mergeManagedPdfDocuments: vi.fn(),
  applyPdfEdits: vi.fn(),
  downloadDocument: vi.fn(),
}));

import EditPdfPage from "../pages/EditPdfPage";
import * as api from "../services/api";
import {
  formatPageDimensions,
  isOrderModified,
  isValidCompletePermutation,
  reorderPageArray,
} from "../utils/pageManagementUtils";

const FAKE_PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37,
]).buffer;

const DOC_MAIN = {
  id: "doc-pm-1",
  original_filename: "manual.pdf",
  file_size: 64000,
  page_count: 3,
};

const DOC_EXTRA = {
  id: "doc-pm-extra",
  original_filename: "appendix.pdf",
  file_size: 32000,
  page_count: 2,
};

const DOC_UPDATED = {
  id: "doc-pm-2",
  original_filename: "manual_updated.pdf",
  file_size: 65200,
  page_count: 3,
};

const SAMPLE_PAGE_INFO = {
  document_id: "doc-pm-1",
  original_filename: "manual.pdf",
  file_size: 64000,
  page_count: 3,
  has_page_labels: true,
  pages: [
    {
      page_number: 1,
      width_pt: 595,
      height_pt: 842,
      rotation: 0,
      orientation: "portrait",
      standard_size: "A4",
      page_label: "Intro-1",
      annotation_count: 1,
      image_count: 0,
      has_text: true,
    },
    {
      page_number: 2,
      width_pt: 792,
      height_pt: 612,
      rotation: 90,
      orientation: "landscape",
      standard_size: "Letter",
      page_label: "Body-1",
      annotation_count: 0,
      image_count: 1,
      has_text: true,
    },
    {
      page_number: 3,
      width_pt: 595,
      height_pt: 842,
      rotation: 0,
      orientation: "portrait",
      standard_size: "A4",
      page_label: "Body-2",
      annotation_count: 0,
      image_count: 0,
      has_text: true,
    },
  ],
};

function setupMockPdfJs() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    fillRect: vi.fn(),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,iVBORw0KGgo="
  );
  const mockPage = {
    getViewport: vi.fn(({ scale = 1 }) => ({
      width: 595 * scale,
      height: 842 * scale,
      scale,
    })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    getTextContent: vi.fn(async () => ({ items: [{ str: "Sample text" }] })),
  };
  mockPdfState.getPageMock.mockResolvedValue(mockPage);
  mockPdfState.destroyMock.mockResolvedValue();
  mockPdfState.getDocumentMock.mockReturnValue({
    promise: Promise.resolve({
      numPages: 3,
      getPage: mockPdfState.getPageMock,
      cleanup: vi.fn(),
    }),
    destroy: mockPdfState.destroyMock,
  });
}

describe("Advanced PDF Editor Step 5 — PDF Page Management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupMockPdfJs();
    global.URL.createObjectURL = vi.fn(() => "blob:mock-preview");
    global.URL.revokeObjectURL = vi.fn();

    api.listDocuments.mockResolvedValue({
      items: [DOC_MAIN, DOC_EXTRA],
      total: 2,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingDocumentMetadata.mockImplementation(async (docId) => ({
      document_id: docId,
      original_filename: docId === DOC_UPDATED.id ? DOC_UPDATED.original_filename : DOC_MAIN.original_filename,
      page_count: 3,
      pages: [
        { page_number: 1, width_pt: 595, height_pt: 842, rotation: 0 },
        { page_number: 2, width_pt: 792, height_pt: 612, rotation: 90 },
        { page_number: 3, width_pt: 595, height_pt: 842, rotation: 0 },
      ],
    }));
    api.getEditingPagePreview.mockResolvedValue(
      new Blob(["png"], { type: "image/png" })
    );
    api.getEditingFonts.mockResolvedValue({
      default_family: "liberation_sans",
      families: [
        { family_id: "liberation_sans", display_name: "Liberation Sans", available: true },
      ],
    });
    api.getDocumentPdfBytes.mockResolvedValue(FAKE_PDF_BYTES);
    api.getPageManagementInfo.mockResolvedValue(SAMPLE_PAGE_INFO);
    api.downloadDocument.mockResolvedValue();
  });

  it("computes page-reorder arrays, permutations, and dimension labels accurately", () => {
    expect(reorderPageArray([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(isOrderModified([1, 2, 3], 3)).toBe(false);
    expect(isOrderModified([3, 1, 2], 3)).toBe(true);
    expect(isValidCompletePermutation([3, 1, 2], 3)).toBe(true);
    expect(isValidCompletePermutation([1, 1, 3], 3)).toBe(false);
    expect(formatPageDimensions(SAMPLE_PAGE_INFO.pages[1])).toBe(
      "Letter · 792×612pt · Landscape"
    );
  });

  it("renders thumbnails, supports multi-select, drag reorder preview & save, rotate, insert, duplicate, extract, delete confirm, split, merge, and reloads doc", async () => {
    const mutationResp = (op, msg) => ({
      document_id: DOC_UPDATED.id,
      operation: op,
      original_filename: DOC_MAIN.original_filename,
      edited_filename: DOC_UPDATED.original_filename,
      original_file_size: DOC_MAIN.file_size,
      edited_file_size: DOC_UPDATED.file_size,
      previous_page_count: 3,
      page_count: 3,
      warnings: [],
      message: msg,
      document: DOC_UPDATED,
    });

    api.reorderManagedPdfPages.mockResolvedValue(
      mutationResp("reorder", "Pages reordered successfully.")
    );
    api.rotateManagedPdfPages.mockResolvedValue(
      mutationResp("rotate", "Rotated 1 page(s) by 90° clockwise.")
    );
    api.insertBlankPdfPages.mockResolvedValue(
      mutationResp("insert_blank", "Inserted 1 blank page(s) successfully.")
    );
    api.insertPagesFromAnotherPdf.mockResolvedValue(
      mutationResp("insert_pdf", "Inserted 2 page(s) from selected PDF successfully.")
    );
    api.duplicateManagedPdfPages.mockResolvedValue(
      mutationResp("duplicate", "Duplicated 1 page(s) (1 copy/copies each).")
    );
    api.extractManagedPdfPages.mockResolvedValue(
      mutationResp("extract", "Extracted 1 page(s) into a new PDF.")
    );
    api.deleteManagedPdfPages.mockResolvedValue(
      mutationResp("delete", "Deleted 1 page(s); 2 page(s) remaining.")
    );
    api.splitManagedPdfDocument.mockResolvedValue({
      source_document_id: DOC_UPDATED.id,
      mode: "every_page",
      created_count: 3,
      documents: [
        { ...DOC_UPDATED, id: "split-1", original_filename: "split_p1.pdf", page_count: 1 },
        { ...DOC_UPDATED, id: "split-2", original_filename: "split_p2.pdf", page_count: 1 },
        { ...DOC_UPDATED, id: "split-3", original_filename: "split_p3.pdf", page_count: 1 },
      ],
      warnings: [],
      message: "Split into 3 PDF document(s) successfully.",
    });
    api.mergeManagedPdfDocuments.mockResolvedValue(
      mutationResp("merge", "Merged 2 PDF documents (5 total page(s)) cleanly.")
    );

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    // Confirm all 4 editor tabs exist after loading document
    fireEvent.click(await screen.findByText("manual.pdf"));
    const manageTab = await screen.findByRole("tab", { name: /manage pages/i });
    expect(screen.getByRole("tab", { name: /add overlays/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /edit existing text/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /edit images/i })).toBeInTheDocument();
    fireEvent.click(manageTab);

    await waitFor(() => {
      expect(api.getPageManagementInfo).toHaveBeenCalledWith("doc-pm-1");
    });

    // Verify thumbnail cards, labels, rotation badge, and preview imgs
    expect(await screen.findByTestId("page-thumb-card-1")).toBeInTheDocument();
    expect(screen.getByText(/Page 1 \(Intro-1\)/)).toBeInTheDocument();
    expect(screen.getByText("90°")).toBeInTheDocument();

    // Multi-selection & prevent deleting all pages
    fireEvent.click(screen.getByRole("button", { name: /^Select All$/i }));
    expect(screen.getByText("Selected: 3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Cannot Delete All Pages/i })
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^Clear Selection$/i }));
    expect(screen.getByText("Selected: 0")).toBeInTheDocument();

    // Drag-and-drop reorder page 3 onto position 0 (before page 1): shows proposed banner first
    const card3 = screen.getByTestId("page-thumb-card-3");
    const card1 = screen.getByTestId("page-thumb-card-1");
    const dataTransfer = {
      data: {},
      setData(k, v) {
        this.data[k] = v;
      },
      getData(k) {
        return this.data[k] || "";
      },
      effectAllowed: "move",
      dropEffect: "move",
    };
    fireEvent.dragStart(card3, { dataTransfer });
    fireEvent.dragOver(card1, { dataTransfer });
    fireEvent.drop(card1, { dataTransfer });

    const banner = await screen.findByTestId("reorder-preview-banner");
    expect(banner).toHaveTextContent("[3, 1, 2]");
    expect(api.reorderManagedPdfPages).not.toHaveBeenCalled();

    // Confirm Save Changes -> calls reorder & reloads updated doc
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => {
      expect(api.reorderManagedPdfPages).toHaveBeenCalledWith("doc-pm-1", {
        page_order: [3, 1, 2],
        output_filename: undefined,
      });
    });
    expect(
      await screen.findByText(/Pages reordered successfully\./i)
    ).toBeInTheDocument();

    // Select Page 2 -> Rotate 90, Duplicate, Extract
    fireEvent.click(screen.getByLabelText("Select page 2"));
    fireEvent.click(screen.getByRole("button", { name: "Rotate 90°" }));
    await waitFor(() => {
      expect(api.rotateManagedPdfPages).toHaveBeenCalledWith(DOC_UPDATED.id, {
        angle: 90,
        pages: [2],
        output_filename: undefined,
      });
    });
    expect(
      await screen.findByText(/Rotated 1 page\(s\) by 90° clockwise\./i)
    ).toBeInTheDocument();

    // Select Page 3 -> Duplicate, then Select Page 2 -> Extract
    fireEvent.click(screen.getByLabelText("Select page 3"));
    fireEvent.click(screen.getByRole("button", { name: /^Duplicate$/i }));
    await waitFor(() => {
      expect(api.duplicateManagedPdfPages).toHaveBeenCalledWith(
        DOC_UPDATED.id,
        expect.objectContaining({ pages: [3], count: 1, insert_position: "after_each" })
      );
    });
    expect(
      await screen.findByText(/Duplicated 1 page\(s\)/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Select page 2"));
    fireEvent.click(screen.getByRole("button", { name: /^Extract$/i }));
    await waitFor(() => {
      expect(api.extractManagedPdfPages).toHaveBeenCalledWith(
        DOC_UPDATED.id,
        expect.objectContaining({ pages: [2], preserve_requested_order: true })
      );
    });
    expect(
      await screen.findByText(/Extracted 1 page\(s\) into a new PDF\./i)
    ).toBeInTheDocument();

    // Select Page 1 -> Delete confirmation dialog
    fireEvent.click(screen.getByLabelText("Select page 1"));
    fireEvent.click(
      screen.getByRole("button", { name: /Delete Selected Pages/i })
    );
    expect(
      await screen.findByTestId("page-action-confirm-dialog")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm Action/i }));
    await waitFor(() => {
      expect(api.deleteManagedPdfPages).toHaveBeenCalledWith(DOC_UPDATED.id, {
        pages: [1],
        output_filename: undefined,
      });
    });
    expect(
      await screen.findByText(/Deleted 1 page\(s\); 2 page\(s\) remaining\./i)
    ).toBeInTheDocument();

    // Insert Blank Page & Insert From PDF
    fireEvent.change(screen.getByLabelText("Blank page size"), {
      target: { value: "Legal" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Insert Blank Page$/i }));
    await waitFor(() => {
      expect(api.insertBlankPdfPages).toHaveBeenCalledWith(
        DOC_UPDATED.id,
        expect.objectContaining({ page_size: "Legal" })
      );
    });
    expect(
      await screen.findByText(/Inserted 1 blank page\(s\) successfully\./i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Insert Pages From PDF/i })
    );
    await waitFor(() => {
      expect(api.insertPagesFromAnotherPdf).toHaveBeenCalledWith(
        DOC_UPDATED.id,
        expect.objectContaining({ source_document_id: DOC_EXTRA.id })
      );
    });
    expect(
      await screen.findByText(/Inserted 2 page\(s\) from selected PDF successfully\./i)
    ).toBeInTheDocument();

    // Split with confirmation dialog -> renders split results
    fireEvent.click(screen.getByRole("button", { name: /^Split Document$/i }));
    expect(
      await screen.findByTestId("page-action-confirm-dialog")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm Action/i }));
    expect(await screen.findByTestId("page-split-success")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Download split_p1.pdf"));
    expect(api.downloadDocument).toHaveBeenCalledWith("split-1", "split_p1.pdf");

    // Merge multiple PDFs
    fireEvent.click(screen.getByRole("button", { name: /Merge 2 PDFs/i }));
    await waitFor(() => {
      expect(api.mergeManagedPdfDocuments).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(/Merged 2 PDF documents/i)
    ).toBeInTheDocument();
  });

  it("displays API errors cleanly if a page management request fails", async () => {
    api.insertBlankPdfPages.mockRejectedValueOnce(
      new Error("Maximum page count limit exceeded.")
    );

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByText("manual.pdf"));
    fireEvent.click(await screen.findByRole("tab", { name: /manage pages/i }));
    await screen.findByTestId("page-thumb-card-1");

    fireEvent.click(screen.getByRole("button", { name: /^Insert Blank Page$/i }));
    expect(
      await screen.findByText(/Maximum page count limit exceeded\./i)
    ).toBeInTheDocument();
  });
});
