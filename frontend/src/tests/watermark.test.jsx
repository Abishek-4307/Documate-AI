import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import WatermarkPdfPage from "../pages/WatermarkPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  addPdfWatermark: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-wm-101",
  original_filename: "proposal.pdf",
  file_size: 153600,
  mime_type: "application/pdf",
  page_count: 5,
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

describe("Phase 8 Task 4B Add Watermark Workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_PDF],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:mock-preview");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-preview");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("validates required text, page ranges, builds exact multipart FormData for text watermarks, handles errors, and downloads result", async () => {
    let rejectFirst;
    api.addPdfWatermark
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockResolvedValueOnce({
        document_id: "wm-out-501",
        original_filename: "proposal.pdf",
        watermarked_filename: "proposal_draft.pdf",
        watermark_type: "text",
        pages_watermarked: 3,
        page_count: 5,
        file_size: 162000,
        message: "Applied text watermark to 3 page(s).",
        document: {
          ...SAMPLE_PDF,
          id: "wm-out-501",
          original_filename: "proposal_draft.pdf",
        },
      });

    render(
      <MemoryRouter>
        <WatermarkPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("proposal.pdf");
    fireEvent.click(screen.getByText("proposal.pdf"));

    expect(screen.getByTestId("watermark-settings-preview")).toBeInTheDocument();

    // Blank text shows validation and disables Apply Watermark button
    const textInput = screen.getByLabelText(/Watermark Text/i);
    fireEvent.change(textInput, { target: { value: "   " } });
    expect(screen.getByText("Watermark text is required.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Apply Watermark$/i })
    ).toBeDisabled();

    fireEvent.change(textInput, { target: { value: "DRAFT COPY" } });
    fireEvent.change(screen.getByLabelText(/Font Size/i), {
      target: { value: "54" },
    });
    fireEvent.change(screen.getByLabelText(/Text Color/i), {
      target: { value: "#dc2626" },
    });
    fireEvent.change(screen.getByLabelText(/Opacity/i), {
      target: { value: "0.4" },
    });

    // Diagonal position updates rotation automatically to 45 deg when at 0
    fireEvent.click(screen.getByRole("button", { name: /^Diagonal$/i }));
    expect(screen.getByLabelText(/Rotation Angle/i)).toHaveValue("45");
    expect(screen.getAllByText("45°").length).toBeGreaterThanOrEqual(1);

    // Page range validation against 5-page PDF
    fireEvent.click(screen.getByRole("button", { name: /^Page Ranges$/i }));
    const rangeInput = screen.getByLabelText(/Page Ranges/i);
    fireEvent.change(rangeInput, { target: { value: "1-9" } });
    expect(
      screen.getByText(/exceeds the 5-page document/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Apply Watermark$/i })
    ).toBeDisabled();

    fireEvent.change(rangeInput, { target: { value: "1-2, 5" } });
    fireEvent.change(screen.getByLabelText(/Output Filename/i), {
      target: { value: "proposal_draft" },
    });

    const submitBtn = screen.getByRole("button", {
      name: /^Apply Watermark$/i,
    });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    expect(screen.getByText(/Applying Watermark\.\.\./i)).toBeInTheDocument();
    rejectFirst(new Error("Server validation rejected request."));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Server validation rejected request."
    );

    // Retry and verify FormData entries + success + download
    fireEvent.click(
      screen.getByRole("button", { name: /^Apply Watermark$/i })
    );

    await waitFor(() => {
      expect(api.addPdfWatermark).toHaveBeenCalledTimes(2);
    });
    const submittedForm = api.addPdfWatermark.mock.calls[1][0];
    expect(submittedForm).toBeInstanceOf(FormData);
    expect(submittedForm.get("document_id")).toBe("doc-wm-101");
    expect(submittedForm.get("watermark_type")).toBe("text");
    expect(submittedForm.get("text")).toBe("DRAFT COPY");
    expect(submittedForm.get("font_size")).toBe("54");
    expect(submittedForm.get("color")).toBe("#dc2626");
    expect(submittedForm.get("opacity")).toBe("0.4");
    expect(submittedForm.get("rotation")).toBe("45");
    expect(submittedForm.get("position")).toBe("diagonal");
    expect(submittedForm.get("page_mode")).toBe("range");
    expect(submittedForm.get("page_ranges")).toBe("1-2, 5");
    expect(submittedForm.get("output_filename")).toBe("proposal_draft");

    expect(await screen.findByText("Watermark Applied")).toBeInTheDocument();
    expect(screen.getByText("proposal_draft.pdf")).toBeInTheDocument();
    expect(screen.getByText("3 of 5")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download PDF/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "wm-out-501",
        "proposal_draft.pdf"
      );
    });
  });

  it("validates image uploads (type & 10 MB size), switches to image mode, and submits image multipart payload", async () => {
    api.addPdfWatermark.mockResolvedValue({
      document_id: "wm-img-702",
      original_filename: "proposal.pdf",
      watermarked_filename: "proposal_watermarked.pdf",
      watermark_type: "image",
      pages_watermarked: 1,
      page_count: 5,
      file_size: 185000,
      message: "Applied image watermark to 1 page(s).",
      document: {
        ...SAMPLE_PDF,
        id: "wm-img-702",
        original_filename: "proposal_watermarked.pdf",
      },
    });

    const { container } = render(
      <MemoryRouter>
        <WatermarkPdfPage />
      </MemoryRouter>
    );

    await screen.findByText("proposal.pdf");
    fireEvent.click(screen.getByText("proposal.pdf"));

    fireEvent.click(screen.getByRole("button", { name: /Image Watermark/i }));
    expect(
      screen.getByRole("button", { name: /^Apply Watermark$/i })
    ).toBeDisabled();

    const fileInput = container.querySelector('input[type="file"]');

    // Reject non-image file
    const badTxt = new File(["not image"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badTxt] } });
    expect(await screen.findByText(/unsupported format/i)).toBeInTheDocument();

    // Reject >10 MB image file
    const hugePng = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(hugePng, "size", { value: 11 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [hugePng] } });
    expect(await screen.findByText(/exceeds the 10 MB limit/i)).toBeInTheDocument();

    // Accept valid PNG watermark image
    const validPng = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [validPng] } });
    expect(await screen.findByText("logo.png")).toBeInTheDocument();
    expect(
      screen.getByAltText("Watermark placement preview")
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Image Scale/i), {
      target: { value: "0.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Specific Pages$/i }));
    fireEvent.change(screen.getByLabelText(/Specific Page Numbers/i), {
      target: { value: "3" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /^Apply Watermark$/i })
    );

    await waitFor(() => {
      expect(api.addPdfWatermark).toHaveBeenCalledTimes(1);
    });
    const form = api.addPdfWatermark.mock.calls[0][0];
    expect(form.get("document_id")).toBe("doc-wm-101");
    expect(form.get("watermark_type")).toBe("image");
    expect(form.get("scale")).toBe("0.5");
    expect(form.get("page_mode")).toBe("specific");
    expect(form.get("page_ranges")).toBe("3");
    expect(form.get("image")).toBe(validPng);

    expect(await screen.findByText("Watermark Applied")).toBeInTheDocument();
  });
});
