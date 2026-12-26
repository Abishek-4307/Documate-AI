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

const FAKE_PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37,
]).buffer;

const DOC_V1 = {
  id: "doc-s6-v1",
  original_filename: "policy_v1.pdf",
  file_size: 40000,
  page_count: 2,
};

const DOC_V2 = {
  id: "doc-s6-v2",
  original_filename: "policy_v1_edited.pdf",
  file_size: 40500,
  page_count: 2,
};

const SPAN_DEL = {
  span_id: "p1-b0-l0-s0-del1",
  page_number: 1,
  block_index: 0,
  line_index: 0,
  span_index: 0,
  text: "Obsolete Clause",
  char_count: 15,
  bbox: { x: 0.1, y: 0.15, width: 0.3, height: 0.04 },
  bbox_pt: [60, 120, 240, 152],
  origin: { x: 0.1, y: 0.18 },
  origin_pt: [60, 144],
  direction: "ltr",
  line_dir: [1, 0],
  text_angle_deg: 0,
  writing_mode: 0,
  style: {
    font_name_raw: "Helvetica",
    font_family_resolved: "liberation_sans",
    font_size_pt: 12,
    color: "#0f172a",
    bold: false,
    italic: false,
    flags: 0,
    ascender: 0.9,
    descender: -0.2,
    is_fallback_font: false,
    fallback_note: null,
  },
};

function setupPdfJs() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    fillRect: vi.fn(),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,iVBORw0KGgo="
  );
  mockPdfState.getPageMock.mockResolvedValue({
    getViewport: vi.fn(({ scale = 1 }) => ({
      width: 595 * scale,
      height: 842 * scale,
      scale,
    })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    getTextContent: vi.fn(async () => ({ items: [{ str: "Obsolete Clause" }] })),
  });
  mockPdfState.destroyMock.mockResolvedValue();
  mockPdfState.getDocumentMock.mockReturnValue({
    promise: Promise.resolve({
      numPages: 2,
      getPage: mockPdfState.getPageMock,
      cleanup: vi.fn(),
    }),
    destroy: mockPdfState.destroyMock,
  });
}

describe("Advanced PDF Editor Step 6 — Final Integration, Delete Text, Revisions & Keyboard Nav", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupPdfJs();
    global.URL.createObjectURL = vi.fn(() => "blob:mock");
    global.URL.revokeObjectURL = vi.fn();

    api.listDocuments.mockResolvedValue({
      items: [DOC_V1],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingDocumentMetadata.mockImplementation(async (docId) => ({
      document_id: docId,
      original_filename:
        docId === DOC_V2.id ? DOC_V2.original_filename : DOC_V1.original_filename,
      page_count: 2,
      pages: [
        { page_number: 1, width_pt: 595, height_pt: 842, rotation: 0 },
        { page_number: 2, width_pt: 595, height_pt: 842, rotation: 0 },
      ],
    }));
    api.getEditingPagePreview.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    api.getEditingFonts.mockResolvedValue({
      default_family: "liberation_sans",
      families: [{ family_id: "liberation_sans", display_name: "Liberation Sans", available: true }],
    });
    api.getDocumentPdfBytes.mockResolvedValue(FAKE_PDF_BYTES);
    api.getEditingPageText.mockResolvedValue({
      document_id: DOC_V1.id,
      page_number: 1,
      page_width_pt: 595,
      page_height_pt: 842,
      page_rotation: 0,
      has_extractable_text: true,
      is_likely_scanned: false,
      total_blocks: 1,
      total_lines: 1,
      total_spans: 1,
      blocks: [
        {
          block_id: "b0",
          page_number: 1,
          text: "Obsolete Clause",
          bbox: SPAN_DEL.bbox,
          bbox_pt: SPAN_DEL.bbox_pt,
          lines: [
            {
              line_id: "l0",
              page_number: 1,
              text: "Obsolete Clause",
              bbox: SPAN_DEL.bbox,
              bbox_pt: SPAN_DEL.bbox_pt,
              line_dir: [1, 0],
              text_angle_deg: 0,
              direction: "ltr",
              spans: [SPAN_DEL],
            },
          ],
        },
      ],
    });
    api.resolveEditingTextTarget.mockResolvedValue({
      document_id: DOC_V1.id,
      page_number: 1,
      target_id: "tgt-del-1",
      matched_span_ids: [SPAN_DEL.span_id],
      resolved_text: "Obsolete Clause",
      bbox: SPAN_DEL.bbox,
      bbox_pt: SPAN_DEL.bbox_pt,
      origin: SPAN_DEL.origin,
      origin_pt: SPAN_DEL.origin_pt,
      detected_style: SPAN_DEL.style,
      text_angle_deg: 0,
      direction: "ltr",
      is_multiline: false,
      line_count: 1,
      warnings: [],
    });
    api.replaceExistingPdfText.mockResolvedValue({
      document_id: DOC_V2.id,
      original_filename: DOC_V1.original_filename,
      edited_filename: DOC_V2.original_filename,
      original_file_size: DOC_V1.file_size,
      edited_file_size: DOC_V2.file_size,
      page_count: 2,
      replacements_applied: 1,
      warnings: ["Selected PDF text permanently deleted via redaction."],
      replaced_items: [],
      message: "Applied genuine text deletion cleanly.",
      document: DOC_V2,
    });
    api.getEditingPageImages.mockResolvedValue({
      document_id: DOC_V1.id,
      page_number: 1,
      page_width_pt: 595,
      page_height_pt: 842,
      page_rotation: 0,
      total_images: 0,
      unique_resource_count: 0,
      images: [],
    });
    api.getPageManagementInfo.mockResolvedValue({
      document_id: DOC_V1.id,
      original_filename: DOC_V1.original_filename,
      file_size: DOC_V1.file_size,
      page_count: 2,
      has_page_labels: false,
      pages: [
        { page_number: 1, width_pt: 595, height_pt: 842, rotation: 0, orientation: "portrait", standard_size: "A4", page_label: null, annotation_count: 0, image_count: 0, has_text: true },
        { page_number: 2, width_pt: 595, height_pt: 842, rotation: 0, orientation: "portrait", standard_size: "A4", page_label: null, annotation_count: 0, image_count: 0, has_text: true },
      ],
    });
  });

  it("supports keyboard mode navigation, genuine Delete Text confirmation, and Undo/Redo across saved document revisions", async () => {
    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByText("policy_v1.pdf"));
    const tablist = await screen.findByRole("tablist", { name: /PDF editor modes/i });

    // Only overlay mode should initially fetch backend preview PNGs
    await waitFor(() => {
      expect(api.getEditingPagePreview).toHaveBeenCalled();
    });

    // Keyboard ArrowRight switches modes consistently across all 4 tabs
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /edit existing text/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /edit images/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /manage pages/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: /edit existing text/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // Quick-select text span & permanently delete via two-step Delete Text confirmation
    const spanSelect = await screen.findByLabelText(/Or pick an extracted span/i);
    fireEvent.change(spanSelect, { target: { value: SPAN_DEL.span_id } });
    await waitFor(() => {
      expect(api.resolveEditingTextTarget).toHaveBeenCalled();
    });
    const deleteTextBtn = await screen.findByRole("button", {
      name: /^Delete Text$/i,
    });
    await waitFor(() => {
      expect(deleteTextBtn).not.toBeDisabled();
    });

    fireEvent.click(deleteTextBtn);
    expect(await screen.findByTestId("replace-confirmation-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm Deletion/i }));

    await waitFor(() => {
      expect(api.replaceExistingPdfText).toHaveBeenCalledWith(
        DOC_V1.id,
        expect.objectContaining({
          replacements: [
            expect.objectContaining({
              delete_text: true,
              replacement_text: "",
            }),
          ],
        })
      );
    });

    expect(await screen.findByText("policy_v1_edited.pdf")).toBeInTheDocument();

    // Document-revision Undo Edit switches cleanly back to policy_v1.pdf
    const undoBtn = await screen.findByRole("button", { name: /^Undo Edit$/i });
    fireEvent.click(undoBtn);
    expect(await screen.findByText("policy_v1.pdf")).toBeInTheDocument();

    // Document-revision Redo Edit reapplies policy_v1_edited.pdf cleanly
    const redoBtn = await screen.findByRole("button", { name: /^Redo Edit$/i });
    fireEvent.click(redoBtn);
    expect(await screen.findByText("policy_v1_edited.pdf")).toBeInTheDocument();
  });
});
