import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProtectedRoute from "../components/ProtectedRoute";
import { AuthProvider } from "../context/AuthContext";
import AllToolsPage from "../pages/AllToolsPage";
import PdfMetadataPage from "../pages/PdfMetadataPage";
import ProtectPdfPage from "../pages/ProtectPdfPage";
import UnlockPdfPage from "../pages/UnlockPdfPage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  listDocuments: vi.fn(),
  uploadSinglePdf: vi.fn(),
  uploadMultiplePdfs: vi.fn(),
  protectPdf: vi.fn(),
  unlockPdf: vi.fn(),
  getPdfSecurityMetadata: vi.fn(),
  updatePdfSecurityMetadata: vi.fn(),
  downloadDocument: vi.fn(),
}));

const SAMPLE_PDF = {
  id: "doc-sec-101",
  original_filename: "board_minutes.pdf",
  file_size: 204800,
  mime_type: "application/pdf",
  page_count: 4,
  created_at: "2026-12-18T12:00:00Z",
  updated_at: "2026-12-18T12:00:00Z",
};

describe("Phase 9 Task 5 Frontend Security Tools", () => {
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
      items: [SAMPLE_PDF],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    api.downloadDocument.mockResolvedValue(undefined);
  });

  it("integrates Protect PDF, Unlock PDF, and PDF Metadata routes in AllToolsPage security category and enforces auth", async () => {
    render(
      <MemoryRouter>
        <AllToolsPage />
      </MemoryRouter>
    );

    const protectLink = screen.getByRole("link", { name: /protect pdf/i });
    const unlockLink = screen.getByRole("link", { name: /unlock pdf/i });
    const metadataLink = screen.getByRole("link", { name: /pdf metadata/i });

    expect(protectLink).toHaveAttribute("href", "/tools/protect-pdf");
    expect(unlockLink).toHaveAttribute("href", "/tools/unlock-pdf");
    expect(metadataLink).toHaveAttribute("href", "/tools/pdf-metadata");

    expect(screen.getByRole("link", { name: /sign pdf/i })).toHaveAttribute(
      "href",
      "/tools/sign-pdf"
    );
    expect(screen.getByRole("link", { name: /redact pdf/i })).toHaveAttribute(
      "href",
      "/tools/redact-pdf"
    );

    // Unauthenticated users are redirected away from protected security routes
    api.getCurrentUser.mockRejectedValueOnce({ status: 401, message: "Unauthorized" });
    render(
      <MemoryRouter initialEntries={["/tools/protect-pdf"]}>
        <AuthProvider>
          <Routes>
            <Route
              path="/tools/protect-pdf"
              element={
                <ProtectedRoute>
                  <ProtectPdfPage />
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

  it("validates Protect PDF inputs, handles optional owner password and permissions, clears passwords, and downloads output", async () => {
    api.protectPdf
      .mockRejectedValueOnce({ status: 400, message: "Source PDF is already password-protected." })
      .mockResolvedValueOnce({
        document_id: "prot-202",
        original_filename: "board_minutes.pdf",
        protected_filename: "board_minutes_protected.pdf",
        encryption_algorithm: "AES-256",
        permissions: {
          allow_printing: false,
          allow_copying: false,
          allow_modifying: true,
          allow_annotations: true,
        },
        page_count: 4,
        file_size: 210000,
        message: "PDF encrypted with AES-256 successfully.",
        document: {
          ...SAMPLE_PDF,
          id: "prot-202",
          original_filename: "board_minutes_protected.pdf",
          file_size: 210000,
        },
      });

    render(
      <MemoryRouter>
        <ProtectPdfPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /board_minutes\.pdf/i }));

    const userPwInput = screen.getByLabelText(/^user password/i);
    const ownerPwInput = screen.getByLabelText(/^owner password/i);
    const submitBtn = screen.getByRole("button", { name: /^protect pdf$/i });

    // Short password rejected client-side
    fireEvent.change(userPwInput, { target: { value: "abc" } });
    fireEvent.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/at least 4 characters/i);
    expect(api.protectPdf).not.toHaveBeenCalled();

    // Identical user and owner passwords rejected client-side
    fireEvent.change(userPwInput, { target: { value: "SameSecret!1" } });
    fireEvent.change(ownerPwInput, { target: { value: "SameSecret!1" } });
    fireEvent.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /owner password must be different/i
    );
    expect(api.protectPdf).not.toHaveBeenCalled();

    // Error response still clears both password fields
    fireEvent.change(userPwInput, { target: { value: "UserSecret!1" } });
    fireEvent.change(ownerPwInput, { target: { value: "" } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Source PDF is already password-protected."
      );
    });
    expect(userPwInput.value).toBe("");
    expect(ownerPwInput.value).toBe("");

    // Adjust permissions (printing=false, copying=false, modifying=true, annotations=true) and omit owner password
    fireEvent.click(screen.getByLabelText(/allow printing/i));
    fireEvent.click(screen.getByLabelText(/allow copying text and images/i));
    fireEvent.click(screen.getByLabelText(/allow modifying document/i));
    fireEvent.change(userPwInput, { target: { value: "StrongUser!99" } });
    fireEvent.change(screen.getByLabelText(/output filename/i), {
      target: { value: "board_minutes_protected.pdf" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^protect pdf$/i }));

    await waitFor(() => {
      expect(api.protectPdf).toHaveBeenLastCalledWith({
        document_id: "doc-sec-101",
        user_password: "StrongUser!99",
        owner_password: null,
        allow_printing: false,
        allow_copying: false,
        allow_modifying: true,
        allow_annotations: true,
        output_filename: "board_minutes_protected.pdf",
      });
    });

    // Passwords cleared after success and never stored in browser storage
    expect(userPwInput.value).toBe("");
    expect(ownerPwInput.value).toBe("");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    expect(
      screen.getByText("board_minutes_protected.pdf")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "prot-202",
        "board_minutes_protected.pdf"
      );
    });
  });

  it("supports both direct upload and stored PDF unlocking, validates files, handles wrong-password errors, clears password, and downloads", async () => {
    api.unlockPdf
      .mockRejectedValueOnce({
        status: 400,
        message: "Incorrect password for this PDF.",
      })
      .mockResolvedValueOnce({
        document_id: "unlock-301",
        original_filename: "locked_upload.pdf",
        unlocked_filename: "locked_upload_unlocked.pdf",
        was_encrypted: true,
        page_count: 2,
        file_size: 40960,
        message: "PDF unlocked successfully.",
        document: {
          ...SAMPLE_PDF,
          id: "unlock-301",
          original_filename: "locked_upload_unlocked.pdf",
          page_count: 2,
          file_size: 40960,
        },
      })
      .mockResolvedValueOnce({
        document_id: "unlock-302",
        original_filename: "board_minutes.pdf",
        unlocked_filename: "board_minutes_unlocked.pdf",
        was_encrypted: true,
        page_count: 4,
        file_size: 200000,
        message: "PDF unlocked successfully.",
        document: {
          ...SAMPLE_PDF,
          id: "unlock-302",
          original_filename: "board_minutes_unlocked.pdf",
        },
      });

    const { container } = render(
      <MemoryRouter>
        <UnlockPdfPage />
      </MemoryRouter>
    );

    // 1. Direct upload validation rejects non-PDF file
    const fileInput = container.querySelector('input[type="file"]');
    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/unsupported format/i);

    // 2. Direct upload accepts valid PDF, wrong password clears field & displays error, valid password unlocks
    const pdfFile = new File(["%PDF-1.7 encrypted"], "locked_upload.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    expect((await screen.findAllByText("locked_upload.pdf")).length).toBeGreaterThanOrEqual(1);

    const pwInput = screen.getByLabelText(/^pdf password/i);
    fireEvent.change(pwInput, { target: { value: "WrongPass!1" } });
    fireEvent.click(screen.getByRole("button", { name: /^unlock pdf$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Incorrect password for this PDF."
      );
    });
    expect(pwInput.value).toBe("");

    fireEvent.change(pwInput, { target: { value: "CorrectPass!1" } });
    fireEvent.click(screen.getByRole("button", { name: /^unlock pdf$/i }));

    await waitFor(() => {
      expect(api.unlockPdf).toHaveBeenCalledTimes(2);
    });

    const directFormData = api.unlockPdf.mock.calls[1][0];
    expect(directFormData).toBeInstanceOf(FormData);
    expect(directFormData.get("password")).toBe("CorrectPass!1");
    expect(directFormData.get("file")).toBe(pdfFile);
    expect(directFormData.get("document_id")).toBeNull();
    expect(pwInput.value).toBe("");

    expect(screen.getByText("locked_upload_unlocked.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "unlock-301",
        "locked_upload_unlocked.pdf"
      );
    });

    // 3. Switch to From My Documents mode and unlock stored PDF
    fireEvent.click(screen.getByRole("tab", { name: /from my documents/i }));
    fireEvent.click(await screen.findByRole("button", { name: /board_minutes\.pdf/i }));

    const storedPwInput = screen.getByLabelText(/^pdf password/i);
    fireEvent.change(storedPwInput, { target: { value: "StoredPass!9" } });
    fireEvent.click(screen.getByRole("button", { name: /^unlock pdf$/i }));

    await waitFor(() => {
      expect(api.unlockPdf).toHaveBeenCalledTimes(3);
    });
    const storedFormData = api.unlockPdf.mock.calls[2][0];
    expect(storedFormData.get("document_id")).toBe("doc-sec-101");
    expect(storedFormData.get("password")).toBe("StoredPass!9");
    expect(storedFormData.get("file")).toBeNull();
    expect(storedPwInput.value).toBe("");
    expect(screen.getByText("board_minutes_unlocked.pdf")).toBeInTheDocument();
  });

  it("retrieves, updates, refreshes, and permanently strips PDF metadata with explicit confirmation and download", async () => {
    api.getPdfSecurityMetadata
      .mockResolvedValueOnce({
        document_id: "doc-sec-101",
        original_filename: "board_minutes.pdf",
        title: "Old Draft Title",
        author: "Alice Author",
        subject: "Board Notes",
        keywords: "draft",
        creator: "Writer",
        producer: "PyMuPDF",
        creation_date: "D:20261201100000Z",
        mod_date: "D:20261202100000Z",
        has_xmp_metadata: true,
      })
      .mockResolvedValueOnce({
        document_id: "meta-401",
        original_filename: "board_minutes_metadata.pdf",
        title: "Approved Minutes",
        author: "Alice Author",
        subject: "Board Notes",
        keywords: "final,approved",
        creator: "Writer",
        producer: "PyMuPDF",
        creation_date: "D:20261201100000Z",
        mod_date: "D:20261218150000Z",
        has_xmp_metadata: true,
      })
      .mockResolvedValueOnce({
        document_id: "meta-402",
        original_filename: "board_minutes_clean.pdf",
        title: "",
        author: "",
        subject: "",
        keywords: "",
        creator: "",
        producer: "",
        creation_date: "",
        mod_date: "",
        has_xmp_metadata: false,
      });

    api.updatePdfSecurityMetadata
      .mockResolvedValueOnce({
        document_id: "meta-401",
        original_filename: "board_minutes.pdf",
        updated_filename: "board_minutes_metadata.pdf",
        stripped_all: false,
        metadata: {
          document_id: "meta-401",
          original_filename: "board_minutes_metadata.pdf",
          title: "Approved Minutes",
          author: "Alice Author",
          subject: "Board Notes",
          keywords: "final,approved",
          creator: "Writer",
          producer: "PyMuPDF",
          creation_date: "D:20261201100000Z",
          mod_date: "D:20261218150000Z",
          has_xmp_metadata: true,
        },
        page_count: 4,
        file_size: 205000,
        message: "PDF metadata updated successfully.",
        document: {
          ...SAMPLE_PDF,
          id: "meta-401",
          original_filename: "board_minutes_metadata.pdf",
          file_size: 205000,
        },
      })
      .mockResolvedValueOnce({
        document_id: "meta-402",
        original_filename: "board_minutes_metadata.pdf",
        updated_filename: "board_minutes_clean.pdf",
        stripped_all: true,
        metadata: {
          document_id: "meta-402",
          original_filename: "board_minutes_clean.pdf",
          title: "",
          author: "",
          subject: "",
          keywords: "",
          creator: "",
          producer: "",
          creation_date: "",
          mod_date: "",
          has_xmp_metadata: false,
        },
        page_count: 4,
        file_size: 198000,
        message: "All Info and XMP metadata stripped cleanly.",
        document: {
          ...SAMPLE_PDF,
          id: "meta-402",
          original_filename: "board_minutes_clean.pdf",
          file_size: 198000,
        },
      });

    render(
      <MemoryRouter>
        <PdfMetadataPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /board_minutes\.pdf/i }));

    await waitFor(() => {
      expect(api.getPdfSecurityMetadata).toHaveBeenCalledWith("doc-sec-101");
      expect(screen.getByLabelText(/^title$/i)).toHaveValue("Old Draft Title");
    });
    expect(screen.getByText(/xmp stream: present/i)).toBeInTheDocument();

    // Update Title and Keywords
    fireEvent.change(screen.getByLabelText(/^title$/i), {
      target: { value: "Approved Minutes" },
    });
    fireEvent.change(screen.getByLabelText(/^keywords$/i), {
      target: { value: "final,approved" },
    });
    fireEvent.click(screen.getByRole("button", { name: /update metadata/i }));

    await waitFor(() => {
      expect(api.updatePdfSecurityMetadata).toHaveBeenCalledWith("doc-sec-101", {
        title: "Approved Minutes",
        author: "Alice Author",
        subject: "Board Notes",
        keywords: "final,approved",
        creator: "Writer",
        producer: "PyMuPDF",
        strip_all: false,
        output_filename: null,
      });
      // Metadata automatically refreshed from newly created document
      expect(api.getPdfSecurityMetadata).toHaveBeenCalledWith("meta-401");
    });

    expect(screen.getByText("board_minutes_metadata.pdf")).toBeInTheDocument();

    // Strip button disabled until confirmation checkbox is checked
    const stripButton = screen.getByRole("button", {
      name: /strip all metadata/i,
    });
    expect(stripButton).toBeDisabled();

    fireEvent.click(
      screen.getByLabelText(/i confirm permanently stripping/i)
    );
    expect(stripButton).not.toBeDisabled();
    fireEvent.click(stripButton);

    await waitFor(() => {
      expect(api.updatePdfSecurityMetadata).toHaveBeenLastCalledWith("meta-401", {
        strip_all: true,
        output_filename: null,
      });
      expect(api.getPdfSecurityMetadata).toHaveBeenCalledWith("meta-402");
    });

    expect(screen.getByText(/xmp stream: none/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^title$/i)).toHaveValue("");
    expect(screen.getByText("board_minutes_clean.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() => {
      expect(api.downloadDocument).toHaveBeenCalledWith(
        "meta-402",
        "board_minutes_clean.pdf"
      );
    });
  });

  it("surfaces API errors cleanly when metadata inspection fails", async () => {
    api.getPdfSecurityMetadata.mockRejectedValueOnce({
      status: 400,
      message: "Encrypted PDFs must be unlocked before this operation.",
    });

    render(
      <MemoryRouter>
        <PdfMetadataPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole("button", { name: /board_minutes\.pdf/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Encrypted PDFs must be unlocked before this operation."
      );
    });
  });
});
