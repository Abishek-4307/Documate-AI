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
    constructor({ container, viewport, textContentSource }) {
      this.container = container;
      this.viewport = viewport;
      this.textContentSource = textContentSource;
    }

    async render() {
      const items = this.textContentSource?.items || [];
      items.forEach((it, idx) => {
        const span = document.createElement("span");
        span.textContent = it.str;
        span.dataset.itemIndex = String(idx);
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
  applyPdfEdits: vi.fn(),
  downloadDocument: vi.fn(),
}));

import EditPdfPage from "../pages/EditPdfPage";
import * as api from "../services/api";
import {
  buildInitialFormattingFromTarget,
  buildReplaceTextRequestPayload,
  mapDomSelectionToBackendTarget,
} from "../utils/textSelectionGeometry";

const FAKE_PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;

const SAMPLE_DOC_1 = {
  id: "doc-src-100",
  original_filename: "agreement_v1.pdf",
  file_size: 150000,
  page_count: 2,
  created_at: "2026-12-26T08:00:00Z",
};

const SAMPLE_DOC_2 = {
  id: "doc-out-200",
  original_filename: "agreement_v1_edited.pdf",
  file_size: 152400,
  page_count: 2,
  created_at: "2026-12-26T08:05:00Z",
};

const SAMPLE_META_1 = {
  document_id: "doc-src-100",
  original_filename: "agreement_v1.pdf",
  page_count: 2,
  pages: [
    { page_number: 1, width_pt: 600, height_pt: 800, rotation: 0 },
    { page_number: 2, width_pt: 800, height_pt: 600, rotation: 90 },
  ],
};

const SPAN_ALPHA = {
  span_id: "p1-b0-l0-s0-aaaa1111",
  page_number: 1,
  block_index: 0,
  line_index: 0,
  span_index: 0,
  text: "Duplicate Header",
  char_count: 16,
  bbox: { x: 0.1, y: 0.1, width: 0.25, height: 0.03 },
  bbox_pt: [60, 80, 210, 104],
  origin: { x: 0.1, y: 0.125 },
  origin_pt: [60, 100],
  direction: "ltr",
  line_dir: [1, 0],
  text_angle_deg: 0,
  writing_mode: 0,
  style: {
    font_name_raw: "Helvetica-Bold",
    font_family_resolved: "liberation_sans",
    font_size_pt: 16,
    color: "#1e293b",
    bold: true,
    italic: false,
    flags: 16,
    ascender: 0.9,
    descender: -0.2,
    is_fallback_font: false,
    fallback_note: null,
  },
};

const SPAN_BETA = {
  span_id: "p1-b0-l1-s0-bbbb2222",
  page_number: 1,
  block_index: 0,
  line_index: 1,
  span_index: 0,
  text: "Duplicate Footer",
  char_count: 16,
  bbox: { x: 0.1, y: 0.5, width: 0.25, height: 0.03 },
  bbox_pt: [60, 400, 210, 424],
  origin: { x: 0.1, y: 0.525 },
  origin_pt: [60, 420],
  direction: "ltr",
  line_dir: [1, 0],
  text_angle_deg: 0,
  writing_mode: 0,
  style: {
    font_name_raw: "CustomBrandFont-Regular",
    font_family_resolved: "liberation_serif",
    font_size_pt: 14,
    color: "#334155",
    bold: false,
    italic: true,
    flags: 6,
    ascender: 0.9,
    descender: -0.2,
    is_fallback_font: true,
    fallback_note:
      "Original embedded font 'CustomBrandFont-Regular' is unavailable; falling back to 'Liberation Serif'.",
  },
};

const PAGE_1_TEXT = {
  document_id: "doc-src-100",
  page_number: 1,
  page_width_pt: 600,
  page_height_pt: 800,
  page_rotation: 0,
  has_extractable_text: true,
  is_likely_scanned: false,
  total_blocks: 1,
  total_lines: 2,
  total_spans: 2,
  blocks: [
    {
      block_id: "p1-b0",
      page_number: 1,
      text: "Duplicate Header\nDuplicate Footer",
      bbox: { x: 0.1, y: 0.1, width: 0.25, height: 0.43 },
      bbox_pt: [60, 80, 210, 424],
      lines: [
        {
          line_id: "p1-b0-l0",
          page_number: 1,
          text: "Duplicate Header",
          bbox: SPAN_ALPHA.bbox,
          bbox_pt: SPAN_ALPHA.bbox_pt,
          line_dir: [1, 0],
          text_angle_deg: 0,
          direction: "ltr",
          spans: [SPAN_ALPHA],
        },
        {
          line_id: "p1-b0-l1",
          page_number: 1,
          text: "Duplicate Footer",
          bbox: SPAN_BETA.bbox,
          bbox_pt: SPAN_BETA.bbox_pt,
          line_dir: [1, 0],
          text_angle_deg: 0,
          direction: "ltr",
          spans: [SPAN_BETA],
        },
      ],
    },
  ],
};

const PAGE_2_SCANNED_TEXT = {
  document_id: "doc-src-100",
  page_number: 2,
  page_width_pt: 800,
  page_height_pt: 600,
  page_rotation: 90,
  has_extractable_text: false,
  is_likely_scanned: true,
  total_blocks: 0,
  total_lines: 0,
  total_spans: 0,
  blocks: [],
};

const PAGE_1_UPDATED_TEXT = {
  ...PAGE_1_TEXT,
  document_id: "doc-out-200",
  blocks: [
    {
      ...PAGE_1_TEXT.blocks[0],
      text: "Updated Clause Title\nDuplicate Footer",
      lines: [
        {
          ...PAGE_1_TEXT.blocks[0].lines[0],
          text: "Updated Clause Title",
          spans: [
            {
              ...SPAN_ALPHA,
              span_id: "p1-b0-l0-s0-cccc3333",
              text: "Updated Clause Title",
            },
          ],
        },
        PAGE_1_TEXT.blocks[0].lines[1],
      ],
    },
  ],
};

describe("Step 3 Text Selection Geometry & Payload Helpers", () => {
  it("maps repeated identical text strictly by geometry across lines and zoom, and builds sparse style_overrides", () => {
    const stageRect = { left: 0, top: 0, width: 900, height: 1200 }; // zoomed 1.5x

    // Clicking/selecting specifically over the bottom "Duplicate Footer" region (y ~ 0.5)
    const mappedBottom = mapDomSelectionToBackendTarget({
      clientRects: [{ left: 90, top: 600, right: 315, bottom: 636 }],
      stageRect,
      extractedSpans: [SPAN_ALPHA, SPAN_BETA],
      selectedText: "Duplicate Footer",
      pageNumber: 1,
    });
    expect(mappedBottom.error).toBeNull();
    expect(mappedBottom.selector.span_id).toBe(SPAN_BETA.span_id);

    // Multi-line drag spanning both spans -> emits ordered span_ids
    const mappedMulti = mapDomSelectionToBackendTarget({
      clientRects: [
        { left: 90, top: 120, right: 315, bottom: 156 },
        { left: 90, top: 600, right: 315, bottom: 636 },
      ],
      stageRect,
      extractedSpans: [SPAN_ALPHA, SPAN_BETA],
      selectedText: "Duplicate Header Duplicate Footer",
      pageNumber: 1,
    });
    expect(mappedMulti.error).toBeNull();
    expect(mappedMulti.selector.span_ids).toEqual([
      SPAN_ALPHA.span_id,
      SPAN_BETA.span_id,
    ]);

    // Unmappable box outside any span fails cleanly instead of matching by text
    const badMap = mapDomSelectionToBackendTarget({
      clientRects: [{ left: 700, top: 1000, right: 800, bottom: 1020 }],
      stageRect,
      extractedSpans: [SPAN_ALPHA, SPAN_BETA],
      selectedText: "Duplicate Header",
      pageNumber: 1,
    });
    expect(badMap.error).toMatch(/could not be mapped/i);

    // Only changed style fields appear in style_overrides
    const resolved = {
      document_id: "doc-src-100",
      page_number: 1,
      target_id: "tgt-1",
      matched_span_ids: [SPAN_ALPHA.span_id],
      resolved_text: "Duplicate Header",
      bbox: SPAN_ALPHA.bbox,
      detected_style: SPAN_ALPHA.style,
      direction: "ltr",
    };
    const initFmt = buildInitialFormattingFromTarget(resolved);
    const unchangedPayload = buildReplaceTextRequestPayload({
      resolvedTarget: resolved,
      replacementText: "Clean Title",
      formatting: initFmt,
      initialFormatting: initFmt,
      outputFilename: "",
    });
    expect(unchangedPayload.replacements[0].style_overrides).toBeNull();

    const modifiedPayload = buildReplaceTextRequestPayload({
      resolvedTarget: resolved,
      replacementText: "Clean Title",
      formatting: { ...initFmt, color: "#7c3aed", underline: true },
      initialFormatting: initFmt,
      outputFilename: "clean_agreement",
    });
    expect(modifiedPayload.output_filename).toBe("clean_agreement");
    expect(modifiedPayload.replacements[0].style_overrides).toEqual({
      color: "#7c3aed",
      underline: true,
    });
  });
});

describe("Step 3 Interactive Existing-Text Selection & Editing Workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.getSelection?.()?.removeAllRanges?.();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
    });
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:preview");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }

    mockPdfState.getPageMock.mockImplementation(async (pageNumber) => ({
      pageNumber,
      rotate: pageNumber === 2 ? 90 : 0,
      getViewport: ({ scale }) => ({
        width: (pageNumber === 2 ? 800 : 600) * scale,
        height: (pageNumber === 2 ? 600 : 800) * scale,
        scale,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      getTextContent: async () => ({
        items:
          pageNumber === 1
            ? [{ str: "Duplicate Header" }, { str: "Duplicate Footer" }]
            : [],
      }),
    }));
    mockPdfState.getDocumentMock.mockImplementation(() => ({
      promise: Promise.resolve({
        numPages: 2,
        getPage: mockPdfState.getPageMock,
        cleanup: vi.fn(),
      }),
      destroy: mockPdfState.destroyMock,
    }));

    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_DOC_1],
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
      host_fallback_scripts: ["arabic", "devanagari"],
      rtl_supported: true,
    });
    api.getEditingDocumentMetadata.mockImplementation(async (docId) =>
      docId === SAMPLE_DOC_2.id
        ? { ...SAMPLE_META_1, document_id: SAMPLE_DOC_2.id, original_filename: SAMPLE_DOC_2.original_filename }
        : SAMPLE_META_1
    );
    api.getEditingPagePreview.mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })
    );
    api.getDocumentPdfBytes.mockResolvedValue(FAKE_PDF_BYTES);
    api.getEditingPageText.mockImplementation(async (docId, { pageNumber }) => {
      if (docId === SAMPLE_DOC_2.id) return PAGE_1_UPDATED_TEXT;
      return pageNumber === 2 ? PAGE_2_SCANNED_TEXT : PAGE_1_TEXT;
    });
  });

  async function openDocumentInExistingTextMode() {
    render(
      <MemoryRouter>
        <EditPdfPage />
      </MemoryRouter>
    );
    await screen.findByText("agreement_v1.pdf");
    fireEvent.click(screen.getByText("agreement_v1.pdf"));
    await waitFor(() => {
      expect(api.getEditingDocumentMetadata).toHaveBeenCalledWith("doc-src-100");
    });

    fireEvent.click(screen.getByRole("tab", { name: /Edit Existing Text/i }));
    await waitFor(() => {
      expect(api.getEditingPageText).toHaveBeenCalledWith("doc-src-100", {
        pageNumber: 1,
        includeChars: false,
      });
    });
    await screen.findByTestId("pdfjs-page-stage");
  }

  it("extracts text, resolves clicked/zoomed spans, previews, confirms, replaces text, reloads new PDF & invalidates cache", async () => {
    api.resolveEditingTextTarget
      .mockResolvedValueOnce({
        document_id: "doc-src-100",
        page_number: 1,
        target_id: "tgt-alpha",
        matched_span_ids: [SPAN_ALPHA.span_id],
        resolved_text: "Duplicate Header",
        bbox: SPAN_ALPHA.bbox,
        bbox_pt: SPAN_ALPHA.bbox_pt,
        origin: SPAN_ALPHA.origin,
        origin_pt: SPAN_ALPHA.origin_pt,
        detected_style: SPAN_ALPHA.style,
        text_angle_deg: 0,
        direction: "ltr",
        is_multiline: false,
        line_count: 1,
        warnings: [],
      })
      .mockResolvedValueOnce({
        document_id: "doc-out-200",
        page_number: 1,
        target_id: "tgt-new",
        matched_span_ids: ["p1-b0-l0-s0-cccc3333"],
        resolved_text: "Updated Clause Title",
        bbox: SPAN_ALPHA.bbox,
        bbox_pt: SPAN_ALPHA.bbox_pt,
        origin: SPAN_ALPHA.origin,
        origin_pt: SPAN_ALPHA.origin_pt,
        detected_style: SPAN_ALPHA.style,
        text_angle_deg: 0,
        direction: "ltr",
        is_multiline: false,
        line_count: 1,
        warnings: [],
      });

    let resolveReplacePromise;
    api.replaceExistingPdfText.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReplacePromise = resolve;
        })
    );

    await openDocumentInExistingTextMode();

    // Click over SPAN_ALPHA region inside zoomed PDF.js stage
    fireEvent.click(screen.getByRole("button", { name: /Zoom in/i }));
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("125%");

    const stage = screen.getByTestId("pdfjs-page-stage");
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 1000,
      right: 1000,
      bottom: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerUp(stage, { clientX: 150, clientY: 115 });

    await waitFor(() => {
      expect(api.resolveEditingTextTarget).toHaveBeenCalledWith(
        "doc-src-100",
        expect.objectContaining({
          page_number: 1,
          span_id: SPAN_ALPHA.span_id,
        })
      );
    });

    // Original text & extracted formatting initialized cleanly
    expect(await screen.findByTestId("original-selected-text")).toHaveTextContent(
      "Duplicate Header"
    );
    expect(screen.getByLabelText(/Replacement Text/i)).toHaveValue("Duplicate Header");
    expect(screen.getByLabelText(/Font Family/i)).toHaveValue("liberation_sans");
    expect(screen.getByLabelText(/Existing Bold/i)).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getAllByTestId("selected-span-highlight")).toHaveLength(1);
    expect(screen.getByTestId("selection-boundary-box")).toBeInTheDocument();

    // Override text + font + underline + verify live client preview appears
    fireEvent.change(screen.getByLabelText(/Replacement Text/i), {
      target: { value: "Updated Clause Title" },
    });
    fireEvent.change(screen.getByLabelText(/Font Family/i), {
      target: { value: "liberation_serif" },
    });
    fireEvent.click(screen.getByLabelText(/Existing Underline/i));
    expect(screen.getByTestId("replacement-client-preview")).toHaveTextContent(
      "Updated Clause Title"
    );

    // Require explicit confirmation & prevent duplicate submit while in-flight
    fireEvent.click(screen.getByRole("button", { name: /Review & Replace Text/i }));
    expect(screen.getByTestId("replace-confirmation-panel")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: /Confirm Replacement/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn); // duplicate click while pending must be ignored

    await waitFor(() => {
      expect(api.replaceExistingPdfText).toHaveBeenCalledTimes(1);
    });
    const reqPayload = api.replaceExistingPdfText.mock.calls[0][1];
    expect(reqPayload.replacements[0].style_overrides).toEqual({
      font_family: "liberation_serif",
      underline: true,
    });

    // Finish replacement response -> new doc loaded, selection cleared, cache invalidated & fresh spans fetched
    resolveReplacePromise({
      document_id: "doc-out-200",
      original_filename: "agreement_v1.pdf",
      edited_filename: "agreement_v1_edited.pdf",
      original_file_size: 150000,
      edited_file_size: 152400,
      page_count: 2,
      replacements_applied: 1,
      warnings: ["Original font replaced with serif variant."],
      replaced_items: [],
      message: "Genuinely replaced 1 existing text region(s).",
      document: SAMPLE_DOC_2,
    });

    expect(await screen.findByTestId("existing-replace-success")).toHaveTextContent(
      "agreement_v1_edited.pdf"
    );
    expect(screen.queryByTestId("original-selected-text")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(api.getEditingPageText).toHaveBeenCalledWith("doc-out-200", {
        pageNumber: 1,
        includeChars: false,
      });
    });

    // Download generated PDF & verify continuing editing on the new document works cleanly
    fireEvent.click(screen.getByRole("button", { name: /Download Edited PDF/i }));
    expect(api.downloadDocument).toHaveBeenCalledWith(
      "doc-out-200",
      "agreement_v1_edited.pdf"
    );

    const newStage = screen.getByTestId("pdfjs-page-stage");
    vi.spyOn(newStage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 1000,
      right: 1000,
      bottom: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerUp(newStage, { clientX: 150, clientY: 115 });
    await waitFor(() => {
      expect(api.resolveEditingTextTarget).toHaveBeenCalledWith(
        "doc-out-200",
        expect.objectContaining({
          span_id: "p1-b0-l0-s0-cccc3333",
        })
      );
    });
  });

  it("caches page text on page revisit, handles scanned rotated page 2, clears stale selections, and surfaces 409/422/429 errors", async () => {
    api.resolveEditingTextTarget
      .mockResolvedValueOnce({
        document_id: "doc-src-100",
        page_number: 1,
        target_id: "tgt-beta",
        matched_span_ids: [SPAN_BETA.span_id],
        resolved_text: "Duplicate Footer",
        bbox: SPAN_BETA.bbox,
        bbox_pt: SPAN_BETA.bbox_pt,
        origin: SPAN_BETA.origin,
        origin_pt: SPAN_BETA.origin_pt,
        detected_style: SPAN_BETA.style,
        text_angle_deg: 0,
        direction: "ltr",
        is_multiline: false,
        line_count: 1,
        warnings: [SPAN_BETA.style.fallback_note],
      })
      .mockRejectedValueOnce({
        status: 409,
        message: "Extracted text at the target no longer matches expected_original_text.",
      })
      .mockRejectedValueOnce({
        status: 422,
        message: "Selection matches multiple identical occurrences and is ambiguous.",
      });

    api.replaceExistingPdfText.mockRejectedValueOnce({
      status: 429,
      message: "PDF text editing rate limit exceeded. Please wait briefly before retrying.",
    });

    await openDocumentInExistingTextMode();

    // Select via accessible span dropdown -> displays fallback warning
    fireEvent.change(screen.getByLabelText(/Or pick an extracted span/i), {
      target: { value: SPAN_BETA.span_id },
    });
    expect(await screen.findByTestId("target-warnings-box")).toHaveTextContent(
      /Liberation Serif/i
    );

    // Rate-limit (429) surfaced clearly on replacement attempt
    fireEvent.click(screen.getByRole("button", { name: /Review & Replace Text/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Replacement/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/rate limit exceeded/i);

    // Navigate to Page 2 (rotated 90, scanned) -> clears stale selection and shows scanned notice
    fireEvent.click(screen.getByRole("button", { name: /Next page/i }));
    expect(await screen.findByText(/Scanned Page Detected/i)).toBeInTheDocument();
    expect(screen.queryByTestId("original-selected-text")).not.toBeInTheDocument();

    // Return to Page 1 -> uses cached extraction (no extra getEditingPageText call for page 1!)
    const page1CallsBefore = api.getEditingPageText.mock.calls.filter(
      (c) => c[0] === "doc-src-100" && c[1].pageNumber === 1
    ).length;
    fireEvent.click(screen.getByRole("button", { name: /Previous page/i }));
    await waitFor(() => {
      expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    });
    const page1CallsAfter = api.getEditingPageText.mock.calls.filter(
      (c) => c[0] === "doc-src-100" && c[1].pageNumber === 1
    ).length;
    expect(page1CallsAfter).toBe(page1CallsBefore);

    // 409 stale selection error
    fireEvent.change(screen.getByLabelText(/Or pick an extracted span/i), {
      target: { value: SPAN_ALPHA.span_id },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no longer matches expected_original_text/i
    );

    // 422 ambiguous selection error
    fireEvent.change(screen.getByLabelText(/Or pick an extracted span/i), {
      target: { value: SPAN_ALPHA.span_id },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/ambiguous/i);
  });

  it("handles DOM drag selection across spans, formatting reset, network error, and 401 auth errors cleanly", async () => {
    api.resolveEditingTextTarget.mockResolvedValueOnce({
      document_id: "doc-src-100",
      page_number: 1,
      target_id: "tgt-multi",
      matched_span_ids: [SPAN_ALPHA.span_id, SPAN_BETA.span_id],
      resolved_text: "Duplicate Header\nDuplicate Footer",
      bbox: { x: 0.1, y: 0.1, width: 0.25, height: 0.43 },
      bbox_pt: [60, 80, 210, 424],
      origin: SPAN_ALPHA.origin,
      origin_pt: SPAN_ALPHA.origin_pt,
      detected_style: SPAN_ALPHA.style,
      text_angle_deg: 0,
      direction: "ltr",
      is_multiline: true,
      line_count: 2,
      warnings: ["Multiline selection will be replaced cleanly."],
    });
    api.replaceExistingPdfText.mockRejectedValueOnce({
      status: null,
      isNetworkError: true,
      message: "Network error: Unable to reach DocuMate AI backend.",
    });

    await openDocumentInExistingTextMode();

    const stage = screen.getByTestId("pdfjs-page-stage");
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 1000,
      right: 1000,
      bottom: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const textLayer = screen.getByTestId("pdfjs-text-layer");
    const firstChild = textLayer.querySelector("span") || textLayer;
    const selSpy = vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "Duplicate Header Duplicate Footer",
      getRangeAt: () => ({
        commonAncestorContainer: textLayer,
        startContainer: firstChild,
        endContainer: textLayer,
        getClientRects: () => [
          { left: 100, top: 100, right: 350, bottom: 130 },
          { left: 100, top: 500, right: 350, bottom: 530 },
        ],
      }),
    });

    fireEvent.pointerUp(stage, { clientX: 200, clientY: 510 });
    selSpy.mockRestore();

    await waitFor(() => {
      expect(api.resolveEditingTextTarget).toHaveBeenCalledWith(
        "doc-src-100",
        expect.objectContaining({
          page_number: 1,
          span_ids: [SPAN_ALPHA.span_id, SPAN_BETA.span_id],
        })
      );
    });
    expect(await screen.findAllByTestId("selected-span-highlight")).toHaveLength(2);

    // Override font then click Reset to restore detected Liberation Sans
    fireEvent.change(screen.getByLabelText(/Font Family/i), {
      target: { value: "liberation_mono" },
    });
    expect(screen.getByLabelText(/Font Family/i)).toHaveValue("liberation_mono");
    fireEvent.click(screen.getByRole("button", { name: /^Reset$/i }));
    expect(screen.getByLabelText(/Font Family/i)).toHaveValue("liberation_sans");

    // Network failure on replace surfaced cleanly
    fireEvent.click(screen.getByRole("button", { name: /Review & Replace Text/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Replacement/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Network error/i);

    // Auth 401 failure on re-extraction
    api.getEditingPageText.mockRejectedValueOnce({
      status: 401,
      message: "Authentication credentials were not provided.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Previous page/i }).closest("div") ? screen.getByRole("button", { name: /Next page/i }) : stage);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Authentication/i);
    });
  });
});
