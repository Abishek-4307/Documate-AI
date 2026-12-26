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
  applyPdfEdits: vi.fn(),
  downloadDocument: vi.fn(),
}));

import EditPdfPage from "../pages/EditPdfPage";
import * as api from "../services/api";
import {
  clampCropBox,
  computeMovedImageBox,
  computeResizedImageBox,
  findImagePlacementAtPoint,
  validateImageUploadFile,
} from "../utils/imageEditingGeometry";

const SAMPLE_DOC = {
  id: "doc-img-1",
  original_filename: "brochure.pdf",
  file_size: 40960,
  page_count: 2,
};

const UPDATED_DOC = {
  id: "doc-img-2",
  original_filename: "brochure_edited.pdf",
  file_size: 42100,
  page_count: 2,
};

const SAMPLE_IMAGES_RESPONSE = {
  document_id: "doc-img-1",
  page_number: 1,
  page_width_pt: 595,
  page_height_pt: 842,
  page_rotation: 0,
  total_images: 2,
  unique_resource_count: 1,
  images: [
    {
      image_id: "p1-img0-x5-aaaa1111",
      page_number: 1,
      xref: 5,
      smask_xref: 0,
      occurrence_index: 0,
      occurrence_count: 2,
      is_shared_resource: true,
      in_form_xobject: false,
      is_clipped: false,
      has_transparency: true,
      pixel_width: 400,
      pixel_height: 200,
      bpc: 8,
      colorspace_name: "DeviceRGB",
      format_detected: "png",
      bbox: { x: 0.1, y: 0.1, width: 0.4, height: 0.2 },
      bbox_pt: [59.5, 84.2, 297.5, 252.6],
      unclipped_bbox: { x: 0.1, y: 0.1, width: 0.4, height: 0.2 },
      unclipped_bbox_pt: [59.5, 84.2, 297.5, 252.6],
      transform: [238, 0, 0, 168.4, 59.5, 252.6],
      rotation_deg: 0,
      scale_x: 0.595,
      scale_y: 0.842,
      aspect_ratio: 2.0,
    },
    {
      image_id: "p1-img1-x5-bbbb2222",
      page_number: 1,
      xref: 5,
      smask_xref: 0,
      occurrence_index: 1,
      occurrence_count: 2,
      is_shared_resource: true,
      in_form_xobject: false,
      is_clipped: false,
      has_transparency: true,
      pixel_width: 400,
      pixel_height: 200,
      bpc: 8,
      colorspace_name: "DeviceRGB",
      format_detected: "png",
      bbox: { x: 0.55, y: 0.55, width: 0.3, height: 0.15 },
      bbox_pt: [327.25, 463.1, 505.75, 589.4],
      unclipped_bbox: { x: 0.55, y: 0.55, width: 0.3, height: 0.15 },
      unclipped_bbox_pt: [327.25, 463.1, 505.75, 589.4],
      transform: [178.5, 0, 0, 126.3, 327.25, 589.4],
      rotation_deg: 0,
      scale_x: 0.446,
      scale_y: 0.631,
      aspect_ratio: 2.0,
    },
  ],
};

function setupMockPdfJs() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    fillRect: vi.fn(),
  });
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
      numPages: 2,
      getPage: mockPdfState.getPageMock,
      cleanup: vi.fn(),
    }),
    destroy: mockPdfState.destroyMock,
  });
}

describe("Advanced PDF Editor Step 4 — Image Editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupMockPdfJs();
    global.URL.createObjectURL = vi.fn(() => "blob:mock-image-preview");
    global.URL.revokeObjectURL = vi.fn();

    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_DOC],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingDocumentMetadata.mockResolvedValue({
      document_id: "doc-img-1",
      original_filename: "brochure.pdf",
      page_count: 2,
      pages: [
        { page_number: 1, width_pt: 595, height_pt: 842, rotation: 0 },
        { page_number: 2, width_pt: 595, height_pt: 842, rotation: 0 },
      ],
    });
    api.getEditingPagePreview.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    api.getEditingFonts.mockResolvedValue({
      default_family: "liberation_sans",
      families: [{ family_id: "liberation_sans", display_name: "Liberation Sans", available: true }],
    });
    api.getDocumentPdfBytes.mockResolvedValue(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer
    );
    api.getEditingPageImages.mockImplementation(async (docId) =>
      docId === UPDATED_DOC.id
        ? {
            ...SAMPLE_IMAGES_RESPONSE,
            document_id: UPDATED_DOC.id,
            images: [
              {
                ...SAMPLE_IMAGES_RESPONSE.images[0],
                image_id: "p1-img0-x5-moved",
                bbox: { x: 0.3, y: 0.3, width: 0.4, height: 0.2 },
              },
              SAMPLE_IMAGES_RESPONSE.images[1],
            ],
          }
        : SAMPLE_IMAGES_RESPONSE
    );
    api.getEditingImagePreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    api.downloadDocument.mockResolvedValue();
  });

  it("validates image uploads and computes clamped geometry transforms accurately", () => {
    const okPng = new File(["png"], "photo.png", { type: "image/png" });
    expect(validateImageUploadFile(okPng)).toBe("");

    const badSvg = new File(["<svg/>"], "icon.svg", { type: "image/svg+xml" });
    expect(validateImageUploadFile(badSvg)).toMatch(/supported|format/i);

    const moved = computeMovedImageBox({ x: 0.7, y: 0.85, width: 0.4, height: 0.2 }, 0.2, 0.2);
    expect(moved).toEqual({ x: 0.6, y: 0.8, width: 0.4, height: 0.2 });

    const resizedLocked = computeResizedImageBox(
      { x: 0.1, y: 0.1, width: 0.4, height: 0.2 },
      "se",
      0.2,
      0.01,
      { keepAspectRatio: true }
    );
    expect(resizedLocked.width).toBeCloseTo(0.6, 2);
    expect(resizedLocked.height).toBeCloseTo(0.3, 2);

    const resizedFree = computeResizedImageBox(
      { x: 0.1, y: 0.1, width: 0.4, height: 0.2 },
      "se",
      0.2,
      -0.05,
      { keepAspectRatio: false }
    );
    expect(resizedFree.width).toBeCloseTo(0.6, 2);
    expect(resizedFree.height).toBeCloseTo(0.15, 2);

    expect(clampCropBox({ x: 0.8, y: 0.8, width: 0.5, height: 0.5 })).toEqual({
      x: 0.8,
      y: 0.8,
      width: 0.2,
      height: 0.2,
    });

    const hit = findImagePlacementAtPoint(SAMPLE_IMAGES_RESPONSE.images, { x: 0.2, y: 0.2 });
    expect(hit.image_id).toBe("p1-img0-x5-aaaa1111");
  });

  it("loads image mode, selects image, supports drag move & handle resize at scaled zoom, crop, rotate, replace, and delete", async () => {
    api.movePdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "move",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      target_image_id: "p1-img0-x5-moved",
      updated_image: {
        ...SAMPLE_IMAGES_RESPONSE.images[0],
        image_id: "p1-img0-x5-moved",
        bbox: { x: 0.3, y: 0.3, width: 0.4, height: 0.2 },
      },
      warnings: ["Only selected placement moved."],
      message: "Image placement moved successfully.",
      document: UPDATED_DOC,
    });
    api.resizePdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "resize",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      updated_image: { ...SAMPLE_IMAGES_RESPONSE.images[0], image_id: "p1-img0-x5-moved" },
      warnings: [],
      message: "Image placement resized successfully.",
      document: UPDATED_DOC,
    });
    api.cropPdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "crop",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      updated_image: {
        ...SAMPLE_IMAGES_RESPONSE.images[0],
        image_id: "p1-img0-x5-moved",
        is_clipped: true,
      },
      warnings: [],
      message: "Image non-destructively clipped successfully.",
      document: UPDATED_DOC,
    });
    api.rotatePdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "rotate",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      updated_image: {
        ...SAMPLE_IMAGES_RESPONSE.images[0],
        image_id: "p1-img0-x5-moved",
        rotation_deg: 90,
      },
      warnings: [],
      message: "Image rotated by 90° successfully.",
      document: UPDATED_DOC,
    });
    api.replacePdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "replace",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      updated_image: { ...SAMPLE_IMAGES_RESPONSE.images[0], image_id: "p1-img0-x5-moved" },
      warnings: [],
      message: "Image replaced successfully.",
      document: UPDATED_DOC,
    });
    api.deletePdfImage.mockResolvedValue({
      document_id: UPDATED_DOC.id,
      operation: "delete",
      original_filename: SAMPLE_DOC.original_filename,
      edited_filename: UPDATED_DOC.original_filename,
      original_file_size: SAMPLE_DOC.file_size,
      edited_file_size: UPDATED_DOC.file_size,
      page_count: 2,
      affected_page: 1,
      updated_image: null,
      warnings: [],
      message: "Image placement deleted successfully.",
      document: UPDATED_DOC,
    });

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    const docBtn = await screen.findByText("brochure.pdf");
    fireEvent.click(docBtn);

    const imageModeTab = await screen.findByRole("tab", { name: /edit images/i });
    fireEvent.click(imageModeTab);

    await waitFor(() => {
      expect(api.getEditingPageImages).toHaveBeenCalledWith("doc-img-1", { pageNumber: 1 });
    });

    const imageBoxes = await screen.findAllByTestId("pdf-image-box");
    expect(imageBoxes).toHaveLength(2);

    // Mock zoomed stage bounding rect (1000x1000 at zoom=1.5) to test normalized drag accuracy
    const stage = screen.getByTestId("pdfjs-page-stage");
    stage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 1000,
      height: 1000,
      right: 1000,
      bottom: 1000,
    });

    // Click + drag move on first image box
    const overlay = screen.getByTestId("pdfjs-image-overlay");
    fireEvent.pointerDown(imageBoxes[0], { clientX: 200, clientY: 150, button: 0 });
    await screen.findByTestId("selected-image-controls");
    expect(screen.getByText(/Shared resource \(2 placements\)/i)).toBeInTheDocument();

    fireEvent.pointerMove(overlay, { clientX: 400, clientY: 350 });
    fireEvent.pointerUp(overlay, { clientX: 400, clientY: 350 });

    await waitFor(() => {
      expect(api.movePdfImage).toHaveBeenCalledWith(
        "doc-img-1",
        expect.objectContaining({
          selector: { page_number: 1, image_id: "p1-img0-x5-aaaa1111" },
          x: expect.closeTo(0.3, 2),
          y: expect.closeTo(0.3, 2),
        })
      );
    });

    // Verify post-mutation document reload + download button
    expect(await screen.findByTestId("image-edit-success")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /download edited pdf/i }));
    expect(api.downloadDocument).toHaveBeenCalledWith(UPDATED_DOC.id, UPDATED_DOC.original_filename);

    // Resize handle interaction on updated document
    const updatedBoxes = await screen.findAllByTestId("pdf-image-box");
    const seHandle = await screen.findByTestId("image-resize-handle-se");
    const overlayAfterMove = screen.getByTestId("pdfjs-image-overlay");
    screen.getByTestId("pdfjs-page-stage").getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 1000,
      height: 1000,
      right: 1000,
      bottom: 1000,
    });
    fireEvent.pointerDown(seHandle, { clientX: 700, clientY: 500, button: 0 });
    fireEvent.pointerMove(overlayAfterMove, { clientX: 800, clientY: 550 });
    fireEvent.pointerUp(overlayAfterMove, { clientX: 800, clientY: 550 });
    await waitFor(() => {
      expect(api.resizePdfImage).toHaveBeenCalled();
    });
    expect(await screen.findByText(/Image placement resized successfully\./i)).toBeInTheDocument();

    // Crop preview toggle & submit
    const previewCropChk = screen.getByRole("checkbox", { name: /preview box/i });
    fireEvent.click(previewCropChk);
    expect(await screen.findByTestId("image-crop-preview-box")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /apply crop/i }));
    await waitFor(() => {
      expect(api.cropPdfImage).toHaveBeenCalledWith(
        UPDATED_DOC.id,
        expect.objectContaining({
          crop_mode: "clip",
          crop_box: expect.objectContaining({ width: 0.8, height: 0.8 }),
        })
      );
    });
    expect(await screen.findByText(/Image non-destructively clipped successfully\./i)).toBeInTheDocument();

    // Rotate +90
    fireEvent.click(screen.getByRole("button", { name: "+90°" }));
    await waitFor(() => {
      expect(api.rotatePdfImage).toHaveBeenCalledWith(
        UPDATED_DOC.id,
        expect.objectContaining({ angle: 90 })
      );
    });
    expect(await screen.findByText(/Image rotated by 90° successfully\./i)).toBeInTheDocument();

    // Replace image
    const repInput = screen.getByTestId("replace-image-file-input");
    const pngFile = new File(["pngbytes"], "new_logo.png", { type: "image/png" });
    fireEvent.change(repInput, { target: { files: [pngFile] } });
    fireEvent.click(screen.getByRole("button", { name: /replace selected image/i }));
    await waitFor(() => {
      expect(api.replacePdfImage).toHaveBeenCalledWith(
        UPDATED_DOC.id,
        expect.objectContaining({
          file: pngFile,
          replaceAllShared: false,
        })
      );
    });
    expect(await screen.findByText(/Image replaced successfully\./i)).toBeInTheDocument();

    // Two-step Delete confirmation
    expect(updatedBoxes.length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: /delete selected image/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => {
      expect(api.deletePdfImage).toHaveBeenCalled();
    });
    expect(await screen.findByText(/Image placement deleted successfully\./i)).toBeInTheDocument();
  });

  it("handles empty-image pages, upload validation, add image, and backend error display cleanly", async () => {
    api.getEditingPageImages.mockResolvedValueOnce({
      document_id: "doc-img-1",
      page_number: 1,
      page_width_pt: 595,
      page_height_pt: 842,
      page_rotation: 0,
      total_images: 0,
      unique_resource_count: 0,
      images: [],
    });
    api.addPdfImage.mockRejectedValueOnce(new Error("Corrupt WebP stream rejected."));

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByText("brochure.pdf"));
    fireEvent.click(await screen.findByRole("tab", { name: /edit images/i }));

    expect(await screen.findByTestId("no-page-images-notice")).toBeInTheDocument();

    const addInput = screen.getByTestId("add-image-file-input");
    const badFile = new File(["bad"], "doc.txt", { type: "text/plain" });
    fireEvent.change(addInput, { target: { files: [badFile] } });
    expect(await screen.findByText(/unsupported image format|png, jpg\/jpeg, and webp/i)).toBeInTheDocument();

    const goodWebp = new File(["webp"], "badge.webp", { type: "image/webp" });
    fireEvent.change(addInput, { target: { files: [goodWebp] } });
    fireEvent.click(screen.getByRole("button", { name: /place image on page/i }));

    expect(await screen.findByText(/Corrupt WebP stream rejected\./i)).toBeInTheDocument();
  });
});
