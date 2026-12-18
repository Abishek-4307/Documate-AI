"""Focused pytest suite for Phase 7 document conversion endpoints and services."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import uuid
import zipfile

from docx import Document as DocxDocument
from fastapi.testclient import TestClient
import fitz
from openpyxl import Workbook, load_workbook
from PIL import Image
from pptx import Presentation
from pypdf import PdfReader, PdfWriter
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from main import app

TEST_SECRET_KEY = "test-only-signing-secret-do-not-use-in-production-123456"


def make_text_pdf_bytes(pages_text: list[str]) -> bytes:
    """Create a valid PDF with readable text per page using PyMuPDF."""
    doc = fitz.open()
    try:
        for text in pages_text:
            page = doc.new_page(width=595, height=842)
            page.insert_text((72, 90), text, fontsize=14)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def make_table_pdf_bytes() -> bytes:
    """Create a PDF containing a drawn grid table so pdfplumber extracts columns cleanly."""
    doc = fitz.open()
    try:
        page = doc.new_page(width=595, height=842)
        rows = [
            ["Quarter", "Revenue", "Region"],
            ["Q1", "12000", "North"],
            ["Q2", "18500", "South"],
        ]
        x0, y0 = 60, 80
        col_w, row_h = 140, 32
        for r_idx, row in enumerate(rows):
            for c_idx, cell in enumerate(row):
                rx = x0 + c_idx * col_w
                ry = y0 + r_idx * row_h
                page.draw_rect(fitz.Rect(rx, ry, rx + col_w, ry + row_h))
                page.insert_text((rx + 8, ry + 20), cell, fontsize=11)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def make_encrypted_pdf_bytes() -> bytes:
    """Create a password-encrypted PDF."""
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.encrypt("secret123")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def make_image_bytes(fmt: str, size: tuple[int, int], color: tuple[int, ...]) -> bytes:
    """Generate in-memory JPEG or PNG bytes."""
    mode = "RGBA" if fmt.upper() == "PNG" and len(color) == 4 else "RGB"
    img = Image.new(mode, size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt.upper())
    return buf.getvalue()


def make_docx_bytes(text: str = "Hello DocuMate") -> bytes:
    """Build a minimal valid .docx file in memory."""
    doc = DocxDocument()
    doc.add_paragraph(text)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def make_xlsx_bytes() -> bytes:
    """Build a minimal valid .xlsx file in memory."""
    wb = Workbook()
    ws = wb.active
    ws.append(["Item", "Qty"])
    ws.append(["Report", 3])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def make_pptx_bytes() -> bytes:
    """Build a minimal valid .pptx file in memory."""
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[0])
    if slide.shapes.title:
        slide.shapes.title.text = "DocuMate Deck"
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for conversion tests."""
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=test_engine,
    )
    Base.metadata.create_all(bind=test_engine)

    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


@pytest.fixture
def conv_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """FastAPI TestClient configured with isolated DB and temporary storage path."""
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    password = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Conversion Tester",
            "email": email,
            "password": password,
            "confirm_password": password,
        },
    )
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_raw_pdf(
    client: TestClient,
    headers: dict[str, str],
    filename: str,
    raw_bytes: bytes,
) -> dict:
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw_bytes, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def test_unauthenticated_conversion_rejected(conv_client: TestClient) -> None:
    """All conversion endpoints must reject unauthenticated requests with 401."""
    assert conv_client.get("/api/v1/conversion/capabilities").status_code == 401
    assert (
        conv_client.post(
            "/api/v1/conversion/convert",
            json={
                "document_id": "00000000-0000-0000-0000-000000000001",
                "conversion_type": "pdf_to_word",
            },
        ).status_code
        == 401
    )
    assert (
        conv_client.post(
            "/api/v1/conversion/to-pdf",
            data={"conversion_type": "jpg_to_pdf"},
            files=[("files", ("sample.jpg", make_image_bytes("JPEG", (20, 20), (10, 20, 30)), "image/jpeg"))],
        ).status_code
        == 401
    )


def test_pdf_to_word_excel_and_powerpoint_conversions(
    conv_client: TestClient,
) -> None:
    """Convert stored PDFs to valid DOCX, XLSX (structured cells), and PPTX slides while preserving source."""
    headers = _auth_headers(conv_client, "office_from_pdf@example.com")

    text_pdf = make_text_pdf_bytes(["DocuMate Heading\nFirst body paragraph.", "Second slide content"])
    text_hash = hashlib.sha256(text_pdf).hexdigest()
    text_doc = _upload_raw_pdf(conv_client, headers, "briefing.pdf", text_pdf)

    # 1. PDF -> Word
    word_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=headers,
        json={"document_id": text_doc["id"], "conversion_type": "pdf_to_word"},
    )
    assert word_resp.status_code == 201
    word_data = word_resp.json()
    assert word_data["output_format"] == "docx"
    assert word_data["converted_filename"] == "briefing.docx"
    assert (
        word_data["mime_type"]
        == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    dl_word = conv_client.get(f"/api/v1/documents/{word_data['document_id']}/download", headers=headers)
    assert dl_word.status_code == 200
    assert dl_word.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    parsed_docx = DocxDocument(io.BytesIO(dl_word.content))
    docx_full_text = "\n".join(p.text for p in parsed_docx.paragraphs)
    assert "DocuMate Heading" in docx_full_text
    assert "Second slide content" in docx_full_text

    # 2. PDF -> PowerPoint
    ppt_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=headers,
        json={"document_id": text_doc["id"], "conversion_type": "pdf_to_powerpoint"},
    )
    assert ppt_resp.status_code == 201
    ppt_data = ppt_resp.json()
    assert ppt_data["output_format"] == "pptx"
    assert ppt_data["converted_filename"] == "briefing.pptx"
    dl_ppt = conv_client.get(f"/api/v1/documents/{ppt_data['document_id']}/download", headers=headers)
    assert dl_ppt.status_code == 200
    parsed_prs = Presentation(io.BytesIO(dl_ppt.content))
    assert len(parsed_prs.slides) == 2
    slide_1_text = "\n".join(s.text for s in parsed_prs.slides[0].shapes if s.has_text_frame)
    slide_2_text = "\n".join(s.text for s in parsed_prs.slides[1].shapes if s.has_text_frame)
    assert "DocuMate Heading" in slide_1_text
    assert "Second slide content" in slide_2_text

    # 3. PDF -> Excel (structured table rows/columns)
    table_pdf = make_table_pdf_bytes()
    table_doc = _upload_raw_pdf(conv_client, headers, "revenue.pdf", table_pdf)
    xlsx_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=headers,
        json={"document_id": table_doc["id"], "conversion_type": "pdf_to_excel"},
    )
    assert xlsx_resp.status_code == 201
    xlsx_data = xlsx_resp.json()
    assert xlsx_data["output_format"] == "xlsx"
    assert xlsx_data["converted_filename"] == "revenue.xlsx"
    dl_xlsx = conv_client.get(f"/api/v1/documents/{xlsx_data['document_id']}/download", headers=headers)
    assert dl_xlsx.status_code == 200
    wb = load_workbook(io.BytesIO(dl_xlsx.content))
    ws = wb.active
    rows = [[cell.value for cell in row] for row in ws.iter_rows()]
    flattened = [str(v) for row in rows for v in row if v is not None]
    assert "Quarter" in flattened and "Revenue" in flattened and "18500" in flattened
    # Verify cells are structured across columns rather than stuffed in A1 alone
    assert ws.max_row >= 3
    assert ws.max_column >= 2

    # Original source PDF remains byte-for-byte intact
    orig_dl = conv_client.get(f"/api/v1/documents/{text_doc['id']}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == text_hash


def test_pdf_to_jpg_and_png_single_and_multipage_zip(conv_client: TestClient) -> None:
    """1-page PDF yields image output; multi-page PDF packages rendered pages into a ZIP with application/zip MIME."""
    headers = _auth_headers(conv_client, "pdf_images@example.com")

    single_doc = _upload_raw_pdf(conv_client, headers, "cover.pdf", make_text_pdf_bytes(["Cover Only"]))
    jpg_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=headers,
        json={
            "document_id": single_doc["id"],
            "conversion_type": "pdf_to_jpg",
            "settings": {"dpi": 72, "image_quality": 80},
        },
    )
    assert jpg_resp.status_code == 201
    jpg_data = jpg_resp.json()
    assert jpg_data["output_format"] == "jpg"
    assert jpg_data["mime_type"] == "image/jpeg"
    assert jpg_data["converted_filename"] == "cover.jpg"
    dl_jpg = conv_client.get(f"/api/v1/documents/{jpg_data['document_id']}/download", headers=headers)
    assert dl_jpg.status_code == 200
    with Image.open(io.BytesIO(dl_jpg.content)) as img:
        assert img.format == "JPEG"

    multi_doc = _upload_raw_pdf(
        conv_client, headers, "slides.pdf", make_text_pdf_bytes(["Page 1", "Page 2", "Page 3"])
    )
    png_zip_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=headers,
        json={
            "document_id": multi_doc["id"],
            "conversion_type": "pdf_to_png",
            "settings": {"dpi": 150},
        },
    )
    assert png_zip_resp.status_code == 201
    zip_data = png_zip_resp.json()
    assert zip_data["output_format"] == "zip"
    assert zip_data["mime_type"] == "application/zip"
    assert zip_data["converted_filename"].endswith(".zip")
    assert zip_data["page_count"] == 3

    dl_zip = conv_client.get(f"/api/v1/documents/{zip_data['document_id']}/download", headers=headers)
    assert dl_zip.status_code == 200
    assert dl_zip.headers["content-type"].startswith("application/zip")
    with zipfile.ZipFile(io.BytesIO(dl_zip.content), "r") as zf:
        names = zf.namelist()
        assert names == ["page_001.png", "page_002.png", "page_003.png"]
        with Image.open(io.BytesIO(zf.read("page_002.png"))) as p2:
            assert p2.format == "PNG"


def test_jpg_and_png_to_pdf_single_and_multiple_preserve_aspect_ratio(
    conv_client: TestClient,
) -> None:
    """Convert uploaded single and multiple JPG/PNG files into valid PDFs preserving page dimensions."""
    headers = _auth_headers(conv_client, "img_to_pdf@example.com")

    wide_jpg = make_image_bytes("JPEG", (400, 200), (20, 80, 200))
    tall_jpg = make_image_bytes("JPEG", (180, 360), (200, 60, 40))

    resp_jpg = conv_client.post(
        "/api/v1/conversion/to-pdf",
        headers=headers,
        data={"conversion_type": "jpg_to_pdf", "output_filename": "scans_bundle"},
        files=[
            ("files", ("scan1.jpg", wide_jpg, "image/jpeg")),
            ("files", ("scan2.jpeg", tall_jpg, "image/jpeg")),
        ],
    )
    assert resp_jpg.status_code == 201
    jpg_pdf_data = resp_jpg.json()
    assert jpg_pdf_data["converted_filename"] == "scans_bundle.pdf"
    assert jpg_pdf_data["mime_type"] == "application/pdf"
    assert jpg_pdf_data["page_count"] == 2

    dl_pdf = conv_client.get(f"/api/v1/documents/{jpg_pdf_data['document_id']}/download", headers=headers)
    reader = PdfReader(io.BytesIO(dl_pdf.content))
    assert len(reader.pages) == 2
    # Page 1 should be wide (~2:1), Page 2 should be tall (~1:2)
    p1_box = reader.pages[0].mediabox
    p2_box = reader.pages[1].mediabox
    assert float(p1_box.width) > float(p1_box.height)
    assert float(p2_box.height) > float(p2_box.width)

    rgba_png = make_image_bytes("PNG", (300, 150), (0, 120, 255, 180))
    resp_png = conv_client.post(
        "/api/v1/conversion/to-pdf",
        headers=headers,
        data={"conversion_type": "png_to_pdf"},
        files=[("files", ("diagram.png", rgba_png, "image/png"))],
    )
    assert resp_png.status_code == 201
    assert resp_png.json()["converted_filename"] == "diagram.pdf"
    assert resp_png.json()["page_count"] == 1


def test_office_to_pdf_missing_libreoffice_and_mocked_success(conv_client: TestClient) -> None:
    """Missing LibreOffice returns 503 honestly; when mocked available, valid Office files convert cleanly."""
    headers = _auth_headers(conv_client, "office_to_pdf@example.com")
    docx_bytes = make_docx_bytes("Contract Draft")
    xlsx_bytes = make_xlsx_bytes()
    pptx_bytes = make_pptx_bytes()

    with patch("app.services.pdf_conversion_service.find_libreoffice_binary", return_value=None):
        cap_resp = conv_client.get("/api/v1/conversion/capabilities", headers=headers)
        assert cap_resp.status_code == 200
        assert cap_resp.json() == {
            "libreoffice_available": False,
            "office_to_pdf_supported": False,
        }

        missing_resp = conv_client.post(
            "/api/v1/conversion/to-pdf",
            headers=headers,
            data={"conversion_type": "word_to_pdf"},
            files=[
                (
                    "files",
                    (
                        "contract.docx",
                        docx_bytes,
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    ),
                )
            ],
        )
        assert missing_resp.status_code == 503
        assert "LibreOffice" in missing_resp.json()["detail"]

    generated_pdf = make_text_pdf_bytes(["Converted by mocked soffice"])

    def fake_soffice(cmd, **kwargs):
        out_dir = Path(cmd[cmd.index("--outdir") + 1])
        (out_dir / "input.pdf").write_bytes(generated_pdf)
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    with (
        patch("app.services.pdf_conversion_service.find_libreoffice_binary", return_value="soffice"),
        patch("app.services.pdf_conversion_service.subprocess.run", side_effect=fake_soffice),
    ):
        for conv_type, fname, payload_bytes in (
            ("word_to_pdf", "contract.docx", docx_bytes),
            ("excel_to_pdf", "budget.xlsx", xlsx_bytes),
            ("powerpoint_to_pdf", "deck.pptx", pptx_bytes),
        ):
            ok_resp = conv_client.post(
                "/api/v1/conversion/to-pdf",
                headers=headers,
                data={"conversion_type": conv_type},
                files=[("files", (fname, payload_bytes, "application/octet-stream"))],
            )
            assert ok_resp.status_code == 201
            body = ok_resp.json()
            assert body["output_format"] == "pdf"
            assert body["mime_type"] == "application/pdf"
            dl = conv_client.get(f"/api/v1/documents/{body['document_id']}/download", headers=headers)
            assert dl.status_code == 200
            assert dl.content.startswith(b"%PDF-")


def test_ownership_isolation_and_invalid_inputs_rejected(
    conv_client: TestClient,
    tmp_path: Path,
) -> None:
    """Reject cross-user conversions, corrupted/encrypted PDFs, spoofed extensions, and zip-slip OOXML."""
    owner_headers = _auth_headers(conv_client, "conv_owner@example.com")
    other_headers = _auth_headers(conv_client, "conv_other@example.com")

    owner_doc = _upload_raw_pdf(conv_client, owner_headers, "secret.pdf", make_text_pdf_bytes(["Private"]))
    cross_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=other_headers,
        json={"document_id": owner_doc["id"], "conversion_type": "pdf_to_word"},
    )
    assert cross_resp.status_code == 404

    encrypted_doc = _upload_raw_pdf(
        conv_client, owner_headers, "locked.pdf", make_text_pdf_bytes(["Temp"])
    )
    for pdf_file in tmp_path.rglob(f"{encrypted_doc['id']}.pdf"):
        pdf_file.write_bytes(make_encrypted_pdf_bytes())
    enc_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=owner_headers,
        json={"document_id": encrypted_doc["id"], "conversion_type": "pdf_to_word"},
    )
    assert enc_resp.status_code == 400
    assert "Encrypted" in enc_resp.json()["detail"]

    # Wrong extension for jpg_to_pdf upload
    bad_ext = conv_client.post(
        "/api/v1/conversion/to-pdf",
        headers=owner_headers,
        data={"conversion_type": "jpg_to_pdf"},
        files=[("files", ("fake.txt", b"not an image", "text/plain"))],
    )
    assert bad_ext.status_code == 400

    # PNG content masquerading with .jpg extension
    png_bytes = make_image_bytes("PNG", (20, 20), (10, 20, 30, 255))
    spoofed = conv_client.post(
        "/api/v1/conversion/to-pdf",
        headers=owner_headers,
        data={"conversion_type": "jpg_to_pdf"},
        files=[("files", ("spoofed.jpg", png_bytes, "image/jpeg"))],
    )
    assert spoofed.status_code == 400
    assert "signature" in spoofed.json()["detail"].lower()

    # Zip-slip malicious OOXML archive
    evil_zip = io.BytesIO()
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("../../evil.txt", "pwn")
        zf.writestr("word/document.xml", "<w:document/>")
    slip_resp = conv_client.post(
        "/api/v1/conversion/to-pdf",
        headers=owner_headers,
        data={"conversion_type": "word_to_pdf"},
        files=[("files", ("malicious.docx", evil_zip.getvalue(), "application/octet-stream"))],
    )
    assert spoofed.status_code == 400
    assert slip_resp.status_code == 400
    assert "Unsafe archive entry" in slip_resp.json()["detail"]

    # Corrupted stored PDF detected during conversion
    corrupt_doc = _upload_raw_pdf(conv_client, owner_headers, "corrupt_target.pdf", make_text_pdf_bytes(["OK"]))
    for pdf_file in tmp_path.rglob(f"{corrupt_doc['id']}.pdf"):
        pdf_file.write_bytes(b"%PDF-1.4\n%%corrupted-garbage-bytes")
    corrupt_resp = conv_client.post(
        "/api/v1/conversion/convert",
        headers=owner_headers,
        json={"document_id": corrupt_doc["id"], "conversion_type": "pdf_to_word"},
    )
    assert corrupt_resp.status_code == 400


def test_db_failure_cleans_up_converted_output_file(
    conv_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """If DB persistence fails after writing converted output, no orphan file remains in storage."""
    headers = _auth_headers(conv_client, "conv_cleanup@example.com")
    source_doc = _upload_raw_pdf(conv_client, headers, "doc.pdf", make_text_pdf_bytes(["Cleanup test"]))

    before_files = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated conversion DB error"),
    ):
        resp = conv_client.post(
            "/api/v1/conversion/convert",
            headers=headers,
            json={"document_id": source_doc["id"], "conversion_type": "pdf_to_word"},
        )
    assert resp.status_code == 500
    after_files = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    assert after_files == before_files
    assert db_session.query(Document).count() == 1
