import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EditPdfPage from "../pages/EditPdfPage";
import * as api from "../services/api";
import {
  buildApplyEditsPayload,
  clientToNormalized,
  moveOperation,
  normalizeBox,
  resizeOperation,
} from "../utils/editorGeometry";

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getEditingDocumentMetadata: vi.fn(),
  getEditingPagePreview: vi.fn(),
  applyPdfEdits: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_DOC = {
  id: "doc-edit-101",
  original_filename: "blueprint.pdf",
  file_size: 204800,
  mime_type: "application/pdf",
  page_count: 2,
  created_at: "2026-12-18T11:00:00Z",
  updated_at: "2026-12-18T11:00:00Z",
};

const SAMPLE_METADATA = {
  document_id: "doc-edit-101",
  original_filename: "blueprint.pdf",
  page_count: 2,
  pages: [
    { page_number: 1, width_pt: 400, height_pt: 600, rotation: 0 },
    { page_number: 2, width_pt: 600, height_pt: 400, rotation: 90 },
  ],
};

describe("Phase 8 Task 5 Editor Geometry Helpers", () => {
  it("converts client coordinates to clamped normalized [0,1] values regardless of zoom/scale", () => {
    const rect1x = { left: 100, top: 200, width: 400, height: 600 };
    expect(clientToNormalized(200, 350, rect1x)).toEqual({ x: 0.25, y: 0.25 });

    // 2x zoomed stage rect yields identical normalized coordinates at proportional pixels
    const rect2x = { left: 100, top: 200, width: 800, height: 1200 };
    expect(clientToNormalized(300, 500, rect2x)).toEqual({ x: 0.25, y: 0.25 });

    // Out-of-bounds clamped inside [0, 1]
    expect(clientToNormalized(50, 1500, rect1x)).toEqual({ x: 0, y: 1 });
  });

  it("normalizes drag boxes, moves/resizes safely within bounds, and strips UI ids for backend payload", () => {
    const box = normalizeBox({ x: 0.8, y: 0.7 }, { x: 0.5, y: 0.9 });
    expect(box).toEqual({ x: 0.5, y: 0.7, width: 0.3, height: 0.2 });

    const rectOp = {
      id: "ui-only-id",
      type: "rect",
      page_number: 1,
      ...box,
      color: "#2563eb",
      fill_color: null,
      stroke_width: 2,
      opacity: 1,
    };
    const moved = moveOperation(rectOp, 0.5, 0.5);
    expect(moved.x + moved.width).toBeLessThanOrEqual(1);
    expect(moved.y + moved.height).toBeLessThanOrEqual(1);

    const resized = resizeOperation(rectOp, 0.1, 0.05);
    expect(resized.width).toBeCloseTo(0.4, 4);
    expect(resized.height).toBeCloseTo(0.25, 4);

    const payload = buildApplyEditsPayload("doc-edit-101", [moved], "final.pdf");
    expect(payload.output_filename).toBe("final.pdf");
    expect(payload.operations[0].id).toBeUndefined();
    expect(payload.operations[0].type).toBe("rect");
  });
});

describe("Phase 8 Task 5 Interactive EditPdfPage Workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_DOC],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingDocumentMetadata.mockResolvedValue(SAMPLE_METADATA);
    api.getEditingPagePreview.mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })
    );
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
  });

  function mockStageBoundingRect(width = 400, height = 600) {
    const stage = screen.getByTestId("pdf-editor-stage");
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    return stage;
  }

  it("loads PDF metadata/previews, supports zoom & multi-page navigation, places all editing types, undo/redo/delete, saves, and downloads", async () => {
    let rejectFirstSave;
    api.applyPdfEdits
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirstSave = reject;
          })
      )
      .mockResolvedValueOnce({
        document_id: "edited-out-999",
        original_filename: "blueprint.pdf",
        edited_filename: "blueprint_annotated.pdf",
        original_file_size: 204800,
        edited_file_size: 215000,
        page_count: 2,
        operations_applied: 5,
        message: "Applied 5 editing operation(s) cleanly.",
        document: {
          ...SAMPLE_DOC,
          id: "edited-out-999",
          original_filename: "blueprint_annotated.pdf",
        },
      });

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("blueprint.pdf");
    fireEvent.click(screen.getByText("blueprint.pdf"));

    await waitFor(() => {
      expect(api.getEditingDocumentMetadata).toHaveBeenCalledWith("doc-edit-101");
    });
    expect(await screen.findByAltText("PDF Page 1 preview")).toBeInTheDocument();

    // Zoom in / zoom out / fit
    fireEvent.click(screen.getByRole("button", { name: /Zoom in/i }));
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("125%");
    fireEvent.click(screen.getByRole("button", { name: /^Fit$/i }));
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("100%");

    const stage = mockStageBoundingRect(400, 600);

    // 1. Add Text at (0.25, 0.20)
    fireEvent.change(screen.getByLabelText(/Text Content/i), {
      target: { value: "Review Approved" },
    });
    fireEvent.pointerDown(stage, {
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: 100,
      clientY: 120,
    });
    expect(await screen.findByTestId("overlay-text")).toHaveTextContent(
      "Review Approved"
    );

    // 2. Draw Highlight box on Page 1 (touch pointer)
    fireEvent.click(screen.getByRole("button", { name: /^Highlight$/i }));
    fireEvent.pointerDown(stage, {
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      clientX: 40,
      clientY: 60,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 240,
      clientY: 120,
    });
    fireEvent.pointerUp(stage, { pointerId: 2, pointerType: "touch" });
    expect(screen.getByTestId("overlay-highlight")).toBeInTheDocument();

    // 3. Draw Rectangle on Page 1
    fireEvent.click(screen.getByRole("button", { name: /^Rectangle$/i }));
    fireEvent.pointerDown(stage, {
      button: 0,
      pointerId: 3,
      pointerType: "mouse",
      clientX: 40,
      clientY: 200,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 3,
      pointerType: "mouse",
      clientX: 160,
      clientY: 320,
    });
    fireEvent.pointerUp(stage, { pointerId: 3, pointerType: "mouse" });
    expect(screen.getByTestId("overlay-rect")).toBeInTheDocument();

    // 4. Draw Line on Page 1 and test Undo + Redo
    fireEvent.click(screen.getByRole("button", { name: /^Line$/i }));
    fireEvent.pointerDown(stage, {
      button: 0,
      pointerId: 4,
      pointerType: "mouse",
      clientX: 40,
      clientY: 420,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 4,
      pointerType: "mouse",
      clientX: 300,
      clientY: 420,
    });
    fireEvent.pointerUp(stage, { pointerId: 4, pointerType: "mouse" });
    expect(screen.getByTestId("overlay-line")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    expect(screen.queryByTestId("overlay-line")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Redo$/i }));
    expect(screen.getByTestId("overlay-line")).toBeInTheDocument();

    // Navigate to Page 2 (rotated 90 deg -> 600x400) and verify Page 1 ops remain preserved
    fireEvent.click(screen.getByRole("button", { name: /Next page/i }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
    expect(await screen.findByAltText("PDF Page 2 preview")).toBeInTheDocument();

    // 5. Freehand stroke on Page 2 (stylus/pen pointer)
    const stageP2 = mockStageBoundingRect(600, 400);
    fireEvent.click(screen.getByRole("button", { name: /^Freehand$/i }));
    fireEvent.pointerDown(stageP2, {
      pointerId: 5,
      pointerType: "pen",
      clientX: 60,
      clientY: 80,
    });
    fireEvent.pointerMove(stageP2, {
      pointerId: 5,
      pointerType: "pen",
      clientX: 180,
      clientY: 160,
    });
    fireEvent.pointerMove(stageP2, {
      pointerId: 5,
      pointerType: "pen",
      clientX: 300,
      clientY: 120,
    });
    fireEvent.pointerUp(stageP2, { pointerId: 5, pointerType: "pen" });
    expect(screen.getByTestId("overlay-freehand")).toBeInTheDocument();

    // Switch back to Page 1 and return to Page 2: existing Page 1 & Page 2 operations stay intact
    fireEvent.click(screen.getByRole("button", { name: /Previous page/i }));
    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getByTestId("overlay-text")).toHaveTextContent("Review Approved");
    expect(screen.getByTestId("overlay-highlight")).toBeInTheDocument();
    expect(screen.getByTestId("overlay-rect")).toBeInTheDocument();
    expect(screen.getByTestId("overlay-line")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Next page/i }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByTestId("overlay-freehand")).toBeInTheDocument();

    // Select freehand overlay via pointerDown, delete it, then restore via Undo
    fireEvent.click(screen.getByRole("button", { name: /^Select$/i }));
    fireEvent.pointerDown(screen.getByTestId("overlay-freehand"), {
      button: 0,
      pointerId: 6,
      pointerType: "mouse",
      isPrimary: true,
      clientX: 180,
      clientY: 160,
    });
    fireEvent.pointerUp(screen.getByTestId("pdf-editor-stage"), {
      pointerId: 6,
      pointerType: "mouse",
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Delete selected overlay/i })
    );
    expect(screen.queryByTestId("overlay-freehand")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    expect(screen.getByTestId("overlay-freehand")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Output Filename/i), {
      target: { value: "blueprint_annotated" },
    });

    // Save -> test error handling first
    fireEvent.click(screen.getByRole("button", { name: /Save Edited PDF/i }));
    expect(screen.getByText(/Saving Edited PDF\.\.\./i)).toBeInTheDocument();
    rejectFirstSave(new Error("Temporary server error"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Temporary server error"
    );

    // Retry save -> verify exact payload & download
    fireEvent.click(screen.getByRole("button", { name: /Save Edited PDF/i }));

    await waitFor(() => {
      expect(api.applyPdfEdits).toHaveBeenCalledTimes(2);
    });
    const savedPayload = api.applyPdfEdits.mock.calls[1][0];
    expect(savedPayload.document_id).toBe("doc-edit-101");
    expect(savedPayload.output_filename).toBe("blueprint_annotated");
    expect(savedPayload.operations).toHaveLength(5);
    expect(savedPayload.operations.map((o) => o.type)).toEqual([
      "text",
      "highlight",
      "rect",
      "line",
      "freehand",
    ]);
    expect(savedPayload.operations[0].page_number).toBe(1);
    expect(savedPayload.operations[0].x).toBe(0.25);
    expect(savedPayload.operations[0].y).toBe(0.2);
    expect(savedPayload.operations[4].page_number).toBe(2);

    expect(await screen.findByText("Edited PDF Saved")).toBeInTheDocument();
    expect(screen.getByText("blueprint_annotated.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download PDF/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "edited-out-999",
        "blueprint_annotated.pdf"
      );
    });
  });

  it("supports textbox & circle creation, clamps out-of-bounds normalized coords, and handles pointer cancellation safely", async () => {
    api.applyPdfEdits.mockResolvedValueOnce({
      document_id: "edited-shapes-1",
      original_filename: "blueprint.pdf",
      edited_filename: "blueprint_edited.pdf",
      original_file_size: 204800,
      edited_file_size: 210000,
      page_count: 2,
      operations_applied: 2,
      message: "Applied 2 editing operation(s) cleanly.",
      document: { ...SAMPLE_DOC, id: "edited-shapes-1" },
    });

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("blueprint.pdf");
    fireEvent.click(screen.getByText("blueprint.pdf"));
    expect(await screen.findByAltText("PDF Page 1 preview")).toBeInTheDocument();

    const stage = mockStageBoundingRect(400, 600);

    // Text Box with alignment + pointer drag extending beyond stage edges (clamped to 0..1)
    fireEvent.click(screen.getByRole("button", { name: /^Text Box$/i }));
    fireEvent.change(screen.getByLabelText(/Text Content/i), {
      target: { value: "Callout Note" },
    });
    fireEvent.change(screen.getByLabelText(/Text Alignment/i), {
      target: { value: "center" },
    });
    fireEvent.pointerDown(stage, {
      pointerId: 10,
      pointerType: "touch",
      isPrimary: true,
      clientX: -40,
      clientY: 60,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 10,
      pointerType: "touch",
      clientX: 200,
      clientY: 180,
    });
    fireEvent.pointerUp(stage, { pointerId: 10, pointerType: "touch" });
    expect(screen.getByTestId("overlay-textbox")).toHaveTextContent(
      "Callout Note"
    );

    // Circle creation dragging beyond bottom-right stage edge (clamped <= 1.0)
    fireEvent.click(screen.getByRole("button", { name: /^Circle$/i }));
    fireEvent.pointerDown(stage, {
      pointerId: 11,
      pointerType: "pen",
      clientX: 280,
      clientY: 420,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 11,
      pointerType: "pen",
      clientX: 900,
      clientY: 1200,
    });
    fireEvent.pointerUp(stage, { pointerId: 11, pointerType: "pen" });
    expect(screen.getByTestId("overlay-circle")).toBeInTheDocument();

    // Pointer cancel aborts an in-progress Rectangle without adding it
    fireEvent.click(screen.getByRole("button", { name: /^Rectangle$/i }));
    fireEvent.pointerDown(stage, {
      pointerId: 12,
      pointerType: "touch",
      clientX: 50,
      clientY: 50,
    });
    fireEvent.pointerMove(stage, {
      pointerId: 12,
      pointerType: "touch",
      clientX: 150,
      clientY: 150,
    });
    fireEvent.pointerCancel(stage, { pointerId: 12, pointerType: "touch" });
    expect(screen.queryByTestId("overlay-rect")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save Edited PDF/i }));
    await waitFor(() => {
      expect(api.applyPdfEdits).toHaveBeenCalledTimes(1);
    });

    const payload = api.applyPdfEdits.mock.calls[0][0];
    expect(payload.operations).toHaveLength(2);

    const [textboxOp, circleOp] = payload.operations;
    expect(textboxOp.type).toBe("textbox");
    expect(textboxOp.text).toBe("Callout Note");
    expect(textboxOp.align).toBe("center");
    expect(textboxOp.x).toBeGreaterThanOrEqual(0);
    expect(textboxOp.y).toBeGreaterThanOrEqual(0);
    expect(textboxOp.x + textboxOp.width).toBeLessThanOrEqual(1);
    expect(textboxOp.y + textboxOp.height).toBeLessThanOrEqual(1);

    expect(circleOp.type).toBe("circle");
    expect(circleOp.x).toBeGreaterThanOrEqual(0);
    expect(circleOp.y).toBeGreaterThanOrEqual(0);
    expect(circleOp.width).toBeGreaterThan(0);
    expect(circleOp.height).toBeGreaterThan(0);
    expect(circleOp.x + circleOp.width).toBeLessThanOrEqual(1);
    expect(circleOp.y + circleOp.height).toBeLessThanOrEqual(1);
  });

  it("displays metadata error cleanly if loading fails", async () => {
    api.getEditingDocumentMetadata.mockRejectedValueOnce(
      new Error("Encrypted PDFs cannot be opened for editing.")
    );

    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("blueprint.pdf");
    fireEvent.click(screen.getByText("blueprint.pdf"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Encrypted PDFs cannot be opened for editing."
    );
  });
});
