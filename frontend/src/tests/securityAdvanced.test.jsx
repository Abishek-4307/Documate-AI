import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import RedactPdfPage from "../pages/RedactPdfPage";
import SignPdfPage from "../pages/SignPdfPage";
import VerifySignaturesPage from "../pages/VerifySignaturesPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  getEditingDocumentMetadata: vi.fn(),
  getEditingPagePreview: vi.fn(),
  redactPdf: vi.fn(),
  signPdf: vi.fn(),
  getPdfSignatures: vi.fn(),
  verifyPdfSignatures: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_DOC = {
  id: "doc-task6-101",
  original_filename: "merger_agreement.pdf",
  file_size: 307200,
  mime_type: "application/pdf",
  page_count: 2,
  created_at: "2026-12-18T14:00:00Z",
  updated_at: "2026-12-18T14:00:00Z",
};

const SAMPLE_PREVIEW_META = {
  document_id: "doc-task6-101",
  original_filename: "merger_agreement.pdf",
  page_count: 2,
  pages: [
    { page_number: 1, width_pt: 400, height_pt: 600, rotation: 0 },
    { page_number: 2, width_pt: 600, height_pt: 400, rotation: 90 },
  ],
};

describe("Phase 9 Task 6 Frontend Redaction, Signing, and Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();

    api.getCurrentUser.mockResolvedValue({
      id: "user-1",
      email: "tester@documate.ai",
      full_name: "Test User",
      is_active: true,
    });
    api.listDocuments.mockResolvedValue({
      items: [SAMPLE_DOC],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.getEditingDocumentMetadata.mockResolvedValue(SAMPLE_PREVIEW_META);
    api.getEditingPagePreview.mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })
    );
    api.downloadDocument.mockResolvedValue(undefined);

    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:preview-url");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-url");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("wires Redact PDF, Sign PDF, and Verify PDF Signatures in AllToolsPage while preserving Task 5 routes and auth protection", async () => {
    render(
      <MemoryRouter>
        <AllToolsPage />
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: /protect pdf/i })).toHaveAttribute(
      "href",
      "/tools/protect-pdf"
    );
    expect(screen.getByRole("link", { name: /unlock pdf/i })).toHaveAttribute(
      "href",
      "/tools/unlock-pdf"
    );
    expect(screen.getByRole("link", { name: /pdf metadata/i })).toHaveAttribute(
      "href",
      "/tools/pdf-metadata"
    );
    expect(screen.getByRole("link", { name: /redact pdf/i })).toHaveAttribute(
      "href",
      "/tools/redact-pdf"
    );
    expect(screen.getByRole("link", { name: /sign pdf/i })).toHaveAttribute(
      "href",
      "/tools/sign-pdf"
    );
    expect(
      screen.getByRole("link", { name: /verify pdf signatures/i })
    ).toHaveAttribute("href", "/tools/verify-signatures");

    api.getCurrentUser.mockRejectedValueOnce({ status: 401, message: "Unauthorized" });
    render(
      <MemoryRouter initialEntries={["/tools/sign-pdf"]}>
        <AuthProvider>
          <Routes>
            <Route
              path="/tools/sign-pdf"
              element={
                <ProtectedRoute>
                  <SignPdfPage />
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

  it("supports Redact PDF rectangle drawing, search terms, options, confirmation, error handling, and download", async () => {
    api.redactPdf
      .mockRejectedValueOnce({
        status: 400,
        message: "No matching text found for the supplied search terms.",
      })
      .mockResolvedValueOnce({
        document_id: "redact-501",
        original_filename: "merger_agreement.pdf",
        redacted_filename: "merger_agreement_redacted.pdf",
        rectangles_applied: 1,
        text_matches_found: 2,
        pages_modified: 1,
        images_removed: true,
        page_count: 2,
        file_size: 295000,
        message: "Permanently redacted 1 rectangle(s) and 2 text match(es) across 1 page(s).",
        document: {
          ...SAMPLE_DOC,
          id: "redact-501",
          original_filename: "merger_agreement_redacted.pdf",
          file_size: 295000,
        },
      });

    render(
      <MemoryRouter>
        <RedactPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /merger_agreement\.pdf/i })
    );

    const stage = await screen.findByTestId("pdf-editor-stage");
    await waitFor(() => {
      expect(screen.getByAltText("PDF Page 1 preview")).toBeInTheDocument();
    });

    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 600,
      right: 400,
      bottom: 600,
    });

    // Draw rectangle in normalized space: x=0.25, y=0.10, width=0.50, height=0.20
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 60, button: 0 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 300, clientY: 180 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 300, clientY: 180 });

    expect(await screen.findByText(/selected redaction regions \(1\)/i)).toBeInTheDocument();

    // Add search terms and options
    const termInput = screen.getByLabelText(/text search redaction/i);
    fireEvent.change(termInput, { target: { value: "SSN-999-00-1111" } });
    fireEvent.click(screen.getByRole("button", { name: /^add$/i }));
    fireEvent.click(screen.getByLabelText(/case-sensitive/i));
    fireEvent.click(screen.getByLabelText(/whole words only/i));
    fireEvent.change(screen.getByLabelText(/replacement label/i), {
      target: { value: "REDACTED" },
    });
    fireEvent.change(screen.getByLabelText(/image handling mode/i), {
      target: { value: "pixels" },
    });
    fireEvent.click(screen.getByLabelText(/clean document info/i));

    // Submitting without confirmation checkbox fails validation
    fireEvent.click(
      screen.getByRole("button", { name: /apply permanent redaction/i })
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/confirm permanent redaction/i);
    expect(api.redactPdf).not.toHaveBeenCalled();

    // Confirm and trigger API error first
    fireEvent.click(screen.getByLabelText(/i confirm permanently redacting/i));
    fireEvent.click(
      screen.getByRole("button", { name: /apply permanent redaction/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "No matching text found for the supplied search terms."
      );
    });

    // Retry and verify exact payload + metrics + download
    fireEvent.click(
      screen.getByRole("button", { name: /apply permanent redaction/i })
    );

    await waitFor(() => {
      expect(api.redactPdf).toHaveBeenLastCalledWith({
        document_id: "doc-task6-101",
        rectangles: [
          {
            page_number: 1,
            x: 0.25,
            y: 0.1,
            width: 0.5,
            height: 0.2,
          },
        ],
        search_terms: ["SSN-999-00-1111"],
        case_sensitive: true,
        whole_word: true,
        fill_color: "#000000",
        replacement_text: "REDACTED",
        image_redaction_mode: "pixels",
        clean_metadata: true,
        output_filename: null,
      });
    });

    expect(
      screen.getByText("merger_agreement_redacted.pdf")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "redact-501",
        "merger_agreement_redacted.pdf"
      );
    });
  });

  it("validates Sign PDF certificates and passphrases, builds multipart FormData with visible placement, clears passphrases, and downloads", async () => {
    api.signPdf
      .mockRejectedValueOnce({
        status: 400,
        message: "Invalid PKCS#12 certificate bundle or incorrect certificate passphrase.",
      })
      .mockResolvedValueOnce({
        document_id: "sig-601",
        original_filename: "merger_agreement.pdf",
        signed_filename: "merger_agreement_signed.pdf",
        field_name: "CFO_Sign_1",
        signature_format: "PAdES (/ETSI.CAdES.detached)",
        cryptographic_signature: true,
        has_visible_appearance: true,
        signer_subject: "CN=CFO Reviewer",
        certificate_issuer: "CN=CFO Reviewer",
        signature: {
          field_name: "CFO_Sign_1",
          signer_subject: "Common Name: CFO Reviewer",
          certificate_issuer: "Common Name: CFO Reviewer",
          is_self_signed: true,
          signing_time: "2026-12-18T14:55:00Z",
          signature_algorithm: "sha256_rsa",
          digest_algorithm: "sha256",
          subfilter: "/ETSI.CAdES.detached",
          reason: "Board approval",
          location: "New York, NY",
          has_visible_appearance: true,
          cryptographically_valid: true,
          document_modified: false,
          modification_level: "none",
          coverage_level: "entire_file",
          trust_status: "untrusted",
          trust_details:
            "Self-signed signer certificate cannot be automatically trusted without an explicit trust store.",
        },
        page_count: 2,
        file_size: 320000,
        message: "PDF signed cryptographically using PAdES (/ETSI.CAdES.detached) (field 'CFO_Sign_1').",
        document: {
          ...SAMPLE_DOC,
          id: "sig-601",
          original_filename: "merger_agreement_signed.pdf",
          file_size: 320000,
        },
      });

    const { container } = render(
      <MemoryRouter>
        <SignPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /merger_agreement\.pdf/i })
    );

    // 1. Unsupported certificate extension & oversized certificate rejected
    const certInput = container.querySelector('input[type="file"]');
    const badCert = new File(["pem"], "cert.pem", { type: "application/x-pem-file" });
    fireEvent.change(certInput, { target: { files: [badCert] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/unsupported format/i);

    const bigCert = new File([new Uint8Array(6 * 1024 * 1024)], "big.p12", {
      type: "application/x-pkcs12",
    });
    fireEvent.change(certInput, { target: { files: [bigCert] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/exceeds the 5 MB limit/i);

    // 2. Upload valid .p12 file
    const validP12 = new File(["p12-binary"], "cfo_signer.p12", {
      type: "application/x-pkcs12",
    });
    fireEvent.change(certInput, { target: { files: [validP12] } });
    expect(await screen.findByText("cfo_signer.p12")).toBeInTheDocument();

    // 3. Whitespace-only passphrase rejected client-side
    const passphraseInput = screen.getByLabelText(/^certificate passphrase/i);
    fireEvent.change(passphraseInput, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /^sign pdf$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/passphrase cannot be empty/i);
    expect(api.signPdf).not.toHaveBeenCalled();

    // 4. Configure optional metadata + visible placement and trigger error first (verifying passphrase clears)
    fireEvent.change(passphraseInput, { target: { value: "WrongP12Pass!" } });
    fireEvent.change(screen.getByLabelText(/signature field name/i), {
      target: { value: "CFO_Sign_1" },
    });
    fireEvent.change(screen.getByLabelText(/signing reason/i), {
      target: { value: "Board approval" },
    });
    fireEvent.change(screen.getByLabelText(/signing location/i), {
      target: { value: "New York, NY" },
    });
    fireEvent.change(screen.getByLabelText(/contact information/i), {
      target: { value: "cfo@documate.ai" },
    });
    fireEvent.click(
      screen.getByLabelText(/include visible signature stamp on page/i)
    );
    await waitFor(() => {
      expect(api.getEditingDocumentMetadata).toHaveBeenCalledWith("doc-task6-101");
    });

    fireEvent.change(screen.getByLabelText(/^x \(0–1\)$/i), {
      target: { value: "0.15" },
    });
    fireEvent.change(screen.getByLabelText(/^y \(0–1\)$/i), {
      target: { value: "0.7" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^sign pdf$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Invalid PKCS#12 certificate bundle or incorrect certificate passphrase."
      );
    });
    expect(passphraseInput.value).toBe("");

    // 5. Submit with valid passphrase and inspect FormData + result + download
    fireEvent.change(passphraseInput, { target: { value: "CorrectP12Pass!99" } });
    fireEvent.click(screen.getByRole("button", { name: /^sign pdf$/i }));

    await waitFor(() => {
      expect(api.signPdf).toHaveBeenCalledTimes(2);
    });

    const formData = api.signPdf.mock.calls[1][0];
    expect(formData).toBeInstanceOf(FormData);
    expect(formData.get("document_id")).toBe("doc-task6-101");
    expect(formData.get("passphrase")).toBe("CorrectP12Pass!99");
    expect(formData.get("certificate")).toBe(validP12);
    expect(formData.get("field_name")).toBe("CFO_Sign_1");
    expect(formData.get("reason")).toBe("Board approval");
    expect(formData.get("location")).toBe("New York, NY");
    expect(formData.get("contact_info")).toBe("cfo@documate.ai");
    expect(formData.get("visible_signature")).toBe("true");
    expect(formData.get("visible_page")).toBe("1");
    expect(formData.get("visible_x")).toBe("0.15");
    expect(formData.get("visible_y")).toBe("0.7");

    expect(passphraseInput.value).toBe("");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    expect(screen.getByText(/cryptographic integrity: valid/i)).toBeInTheDocument();
    expect(screen.getByText(/certificate trust: untrusted/i)).toBeInTheDocument();
    expect(screen.getByText("merger_agreement_signed.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "sig-601",
        "merger_agreement_signed.pdf"
      );
    });
  });

  it("handles signature listing, unsigned documents, valid-but-untrusted status, tampered invalid status, and errors in VerifySignaturesPage", async () => {
    api.getPdfSignatures
      .mockResolvedValueOnce({
        document_id: "doc-task6-101",
        original_filename: "merger_agreement.pdf",
        has_signatures: false,
        signature_count: 0,
        signatures: [],
        message: "Document contains no digital signatures.",
      })
      .mockResolvedValueOnce({
        document_id: "doc-task6-101",
        original_filename: "merger_agreement.pdf",
        has_signatures: true,
        signature_count: 1,
        signatures: [
          {
            field_name: "SigOne",
            signer_subject: "Common Name: Alice",
            certificate_issuer: "Common Name: Alice",
            is_self_signed: true,
            signing_time: "2026-12-18T14:55:00Z",
            signature_algorithm: "sha256_rsa",
            digest_algorithm: "sha256",
            subfilter: "/ETSI.CAdES.detached",
            reason: "Reviewed",
            location: "Boston",
            has_visible_appearance: false,
            cryptographically_valid: true,
            document_modified: false,
            modification_level: "none",
            coverage_level: "entire_file",
            trust_status: "untrusted",
            trust_details: "Self-signed signer certificate cannot be automatically trusted.",
          },
        ],
        message: "Found 1 digital signature(s).",
      });

    api.verifyPdfSignatures
      .mockResolvedValueOnce({
        document_id: "doc-task6-101",
        original_filename: "merger_agreement.pdf",
        has_signatures: true,
        signature_count: 1,
        all_cryptographically_valid: true,
        any_document_modified: false,
        all_trusted: false,
        overall_status: "cryptographically_valid_untrusted",
        summary:
          "All digital signatures are cryptographically valid and unmodified, but signer certificate trust could not be verified against a configured trust store.",
        signatures: [
          {
            field_name: "SigOne",
            signer_subject: "Common Name: Alice",
            certificate_issuer: "Common Name: Alice",
            is_self_signed: true,
            signing_time: "2026-12-18T14:55:00Z",
            signature_algorithm: "sha256_rsa",
            digest_algorithm: "sha256",
            subfilter: "/ETSI.CAdES.detached",
            reason: "Reviewed",
            location: "Boston",
            has_visible_appearance: false,
            cryptographically_valid: true,
            document_modified: false,
            modification_level: "none",
            coverage_level: "entire_file",
            trust_status: "untrusted",
            trust_details: "Self-signed signer certificate cannot be automatically trusted.",
          },
        ],
      })
      .mockResolvedValueOnce({
        document_id: "doc-task6-101",
        original_filename: "merger_agreement.pdf",
        has_signatures: true,
        signature_count: 1,
        all_cryptographically_valid: false,
        any_document_modified: true,
        all_trusted: false,
        overall_status: "invalid",
        summary:
          "One or more digital signatures failed cryptographic integrity verification.",
        signatures: [
          {
            field_name: "SigOne",
            signer_subject: "Common Name: Alice",
            certificate_issuer: "Common Name: Alice",
            is_self_signed: true,
            signing_time: "2026-12-18T14:55:00Z",
            signature_algorithm: "sha256_rsa",
            digest_algorithm: "sha256",
            subfilter: "/ETSI.CAdES.detached",
            reason: null,
            location: null,
            has_visible_appearance: false,
            cryptographically_valid: false,
            document_modified: true,
            modification_level: "other",
            coverage_level: "entire_revision",
            trust_status: "untrusted",
            trust_details: "Self-signed signer certificate cannot be automatically trusted.",
          },
        ],
      })
      .mockRejectedValueOnce({
        status: 400,
        message: "Unable to inspect digital signatures in this PDF.",
      });

    render(
      <MemoryRouter>
        <VerifySignaturesPage />
      </MemoryRouter>
    );

    // 1. Unsigned document handling
    fireEvent.click(
      await screen.findByRole("button", { name: /merger_agreement\.pdf/i })
    );
    expect(await screen.findByText(/no digital signatures found/i)).toBeInTheDocument();

    // 2. Refresh lists 1 signature, verify shows Valid Integrity + Untrusted Certificate separately
    fireEvent.click(screen.getByRole("button", { name: /refresh list/i }));
    expect(await screen.findByText("SigOne")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /verify signatures/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/valid signature integrity \(untrusted certificate\)/i)
      ).toBeInTheDocument();
      expect(screen.getAllByText(/^integrity: valid$/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/^trust: untrusted$/i).length).toBeGreaterThanOrEqual(1);
    });

    // 3. Re-verify returning tampered/invalid state
    fireEvent.click(screen.getByRole("button", { name: /verify signatures/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/invalid \/ tampered cryptographic signature/i)
      ).toBeInTheDocument();
      expect(screen.getAllByText(/^integrity: invalid$/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/^modified after signing$/i).length).toBeGreaterThanOrEqual(1);
    });

    // 4. API error handling
    fireEvent.click(screen.getByRole("button", { name: /verify signatures/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Unable to inspect digital signatures in this PDF."
      );
    });
  });
});
