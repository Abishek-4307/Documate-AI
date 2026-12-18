"""Focused pytest suite for Phase 9 Task 1 PDF protection and unlocking."""

from collections.abc import Generator
from datetime import datetime, timedelta, timezone
import hashlib
import io
import logging
from pathlib import Path
import tempfile
from unittest.mock import patch
import uuid

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import dsa, ec, ed448, rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
from PIL import Image
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.errors import FileNotDecryptedError
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from main import app

TEST_SECRET_KEY = "test-only-signing-secret-do-not-use-in-production-123456"


def make_text_pdf_bytes(text: str = "Confidential Financial Summary") -> bytes:
    """Create a minimal valid 2-page PDF containing readable text."""
    doc = pymupdf.open()
    try:
        p1 = doc.new_page(width=400, height=600)
        p1.insert_text((50, 80), text, fontsize=14)
        p2 = doc.new_page(width=400, height=600)
        p2.insert_text((50, 80), "Second Page Content", fontsize=14)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def make_aes256_encrypted_pdf_bytes(password: str = "DirectSecret!99") -> bytes:
    """Build an AES-256 encrypted PDF directly in memory."""
    writer = PdfWriter()
    reader = PdfReader(io.BytesIO(make_text_pdf_bytes("Direct Locked PDF")))
    writer.append(reader)
    writer.encrypt(password, "OwnerSecret!99", algorithm="AES-256")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Isolated in-memory SQLite session for security tests."""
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
def sec_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """FastAPI TestClient configured with isolated DB and temporary storage."""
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
            "full_name": "Security Tester",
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


def test_unauthenticated_and_cross_user_access_rejected(
    sec_client: TestClient,
) -> None:
    """Enforce 401 when unauthenticated and 404 when accessing another user's PDF."""
    assert (
        sec_client.post(
            "/api/v1/security/protect",
            json={
                "document_id": str(uuid.uuid4()),
                "user_password": "UserPass!123",
            },
        ).status_code
        == 401
    )
    assert (
        sec_client.post(
            "/api/v1/security/unlock",
            data={"document_id": str(uuid.uuid4()), "password": "UserPass!123"},
        ).status_code
        == 401
    )

    owner_headers = _auth_headers(sec_client, "sec_owner@example.com")
    other_headers = _auth_headers(sec_client, "sec_other@example.com")
    doc = _upload_raw_pdf(sec_client, owner_headers, "private.pdf", make_text_pdf_bytes())

    assert (
        sec_client.post(
            "/api/v1/security/protect",
            headers=other_headers,
            json={"document_id": doc["id"], "user_password": "UserPass!123"},
        ).status_code
        == 404
    )
    assert (
        sec_client.post(
            "/api/v1/security/unlock",
            headers=other_headers,
            data={"document_id": doc["id"], "password": "UserPass!123"},
        ).status_code
        == 404
    )


def test_aes256_protection_permissions_and_stored_unlock(
    sec_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Encrypt with AES-256, verify password & permissions, unlock stored doc, and keep original/logs safe."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(sec_client, "sec_protect@example.com")
    src_bytes = make_text_pdf_bytes("Protected Secret Clause")
    src_sha = hashlib.sha256(src_bytes).hexdigest()
    src_doc = _upload_raw_pdf(sec_client, headers, "agreement.pdf", src_bytes)

    user_secret = "ProtectUser!2026"
    owner_secret = "ProtectOwner!2026"

    prot_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "user_password": user_secret,
            "owner_password": owner_secret,
            "allow_printing": True,
            "allow_copying": False,
            "allow_modifying": False,
            "allow_annotations": False,
            "output_filename": "agreement_locked",
        },
    )
    assert prot_resp.status_code == 201
    prot_data = prot_resp.json()
    assert prot_data["encryption_algorithm"] == "AES-256"
    assert prot_data["protected_filename"] == "agreement_locked.pdf"
    assert prot_data["permissions"] == {
        "allow_printing": True,
        "allow_copying": False,
        "allow_modifying": False,
        "allow_annotations": False,
    }
    assert user_secret not in prot_resp.text
    assert owner_secret not in prot_resp.text

    dl_prot = sec_client.get(
        f"/api/v1/documents/{prot_data['document_id']}/download", headers=headers
    )
    assert dl_prot.status_code == 200
    prot_bytes = dl_prot.content

    # Confirm actual AES-256 encryption (/AESV3 in PDF encryption dict)
    assert b"/AESV3" in prot_bytes

    # Cannot read without password
    reader_locked = PdfReader(io.BytesIO(prot_bytes))
    assert reader_locked.is_encrypted
    with pytest.raises(FileNotDecryptedError):
        _ = reader_locked.pages[0].extract_text()
    assert reader_locked.decrypt("WrongPass!99") == 0

    # Correct password opens PDF and preserves exact requested permissions
    with pymupdf.open(stream=prot_bytes, filetype="pdf") as fitz_locked:
        assert fitz_locked.needs_pass
        assert fitz_locked.authenticate("") == 0
        assert fitz_locked.authenticate("WrongPass!99") == 0
        assert fitz_locked.authenticate(user_secret) != 0
        assert bool(fitz_locked.permissions & pymupdf.PDF_PERM_PRINT) is True
        assert bool(fitz_locked.permissions & pymupdf.PDF_PERM_COPY) is False
        assert bool(fitz_locked.permissions & pymupdf.PDF_PERM_MODIFY) is False
        assert bool(fitz_locked.permissions & pymupdf.PDF_PERM_ANNOTATE) is False
        assert "Protected Secret Clause" in fitz_locked[0].get_text()

    # Wrong password on /unlock returns 400
    wrong_unlock = sec_client.post(
        "/api/v1/security/unlock",
        headers=headers,
        data={"document_id": prot_data["document_id"], "password": "WrongPass!99"},
    )
    assert wrong_unlock.status_code == 400
    assert "WrongPass!99" not in wrong_unlock.text

    # Correct password unlocks stored encrypted document cleanly
    unlock_resp = sec_client.post(
        "/api/v1/security/unlock",
        headers=headers,
        data={
            "document_id": prot_data["document_id"],
            "password": user_secret,
            "output_filename": "agreement_unlocked",
        },
    )
    assert unlock_resp.status_code == 201
    unlock_data = unlock_resp.json()
    assert unlock_data["unlocked_filename"] == "agreement_unlocked.pdf"
    assert unlock_data["was_encrypted"] is True
    assert unlock_data["page_count"] == 2
    assert user_secret not in unlock_resp.text

    dl_unlocked = sec_client.get(
        f"/api/v1/documents/{unlock_data['document_id']}/download", headers=headers
    )
    unlocked_reader = PdfReader(io.BytesIO(dl_unlocked.content))
    assert not unlocked_reader.is_encrypted
    assert len(unlocked_reader.pages) == 2
    assert "Protected Secret Clause" in unlocked_reader.pages[0].extract_text()

    # Protected document itself remains encrypted & original PDF SHA-256 unchanged
    dl_prot_again = sec_client.get(
        f"/api/v1/documents/{prot_data['document_id']}/download", headers=headers
    )
    assert PdfReader(io.BytesIO(dl_prot_again.content)).is_encrypted
    dl_orig = sec_client.get(f"/api/v1/documents/{src_doc['id']}/download", headers=headers)
    assert hashlib.sha256(dl_orig.content).hexdigest() == src_sha

    # Zero passwords leaked into logs
    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert user_secret not in log_blob
    assert owner_secret not in log_blob
    assert "WrongPass!99" not in log_blob


def test_direct_encrypted_upload_unlock_and_validation_rejections(
    sec_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Unlock directly uploaded encrypted PDFs; reject wrong passwords, invalid/corrupt, and oversized files."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(sec_client, "sec_direct@example.com")
    direct_pw = "DirectVault!777"
    encrypted_bytes = make_aes256_encrypted_pdf_bytes(direct_pw)

    # Wrong password rejected without creating a document
    bad_pw_resp = sec_client.post(
        "/api/v1/security/unlock",
        headers=headers,
        data={"password": "WrongDirect!1"},
        files={"file": ("vault.pdf", encrypted_bytes, "application/pdf")},
    )
    assert bad_pw_resp.status_code == 400
    assert "WrongDirect!1" not in bad_pw_resp.text

    # Correct password unlocks and persists new unencrypted Document
    ok_resp = sec_client.post(
        "/api/v1/security/unlock",
        headers=headers,
        data={"password": direct_pw},
        files={"file": ("vault.pdf", encrypted_bytes, "application/pdf")},
    )
    assert ok_resp.status_code == 201
    ok_data = ok_resp.json()
    assert ok_data["unlocked_filename"] == "vault_unlocked.pdf"
    assert direct_pw not in ok_resp.text

    dl = sec_client.get(f"/api/v1/documents/{ok_data['document_id']}/download", headers=headers)
    reader = PdfReader(io.BytesIO(dl.content))
    assert not reader.is_encrypted
    assert "Direct Locked PDF" in reader.pages[0].extract_text()

    # Corrupt / invalid PDF rejected cleanly
    assert (
        sec_client.post(
            "/api/v1/security/unlock",
            headers=headers,
            data={"password": direct_pw},
            files={"file": ("broken.pdf", b"not-a-pdf", "application/pdf")},
        ).status_code
        == 400
    )
    assert (
        sec_client.post(
            "/api/v1/security/unlock",
            headers=headers,
            data={"password": direct_pw},
            files={"file": ("corrupt.pdf", b"%PDF-1.4\n%%bad", "application/pdf")},
        ).status_code
        == 400
    )

    # Short/empty protect password rejected with 422 and secret never echoed
    unencrypted_doc = _upload_raw_pdf(sec_client, headers, "plain.pdf", make_text_pdf_bytes())
    short_pw_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={"document_id": unencrypted_doc["id"], "user_password": "ab"},
    )
    assert short_pw_resp.status_code == 422
    assert '"ab"' not in short_pw_resp.text

    # Oversized upload rejected with 413
    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    oversized_bytes = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 64))
    over_resp = sec_client.post(
        "/api/v1/security/unlock",
        headers=headers,
        data={"password": direct_pw},
        files={"file": ("huge.pdf", oversized_bytes, "application/pdf")},
    )
    assert over_resp.status_code == 413

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert direct_pw not in log_blob
    assert "WrongDirect!1" not in log_blob


def test_protect_and_unlock_db_failure_cleans_up_stored_files(
    sec_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """If DB persistence fails during protect or unlock, stored output files are deleted."""
    headers = _auth_headers(sec_client, "sec_cleanup@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "base.pdf", make_text_pdf_bytes())

    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB error"),
    ):
        prot_fail = sec_client.post(
            "/api/v1/security/protect",
            headers=headers,
            json={"document_id": src_doc["id"], "user_password": "SafePass!123"},
        )
        unlock_fail = sec_client.post(
            "/api/v1/security/unlock",
            headers=headers,
            data={"password": "DirectSecret!99"},
            files={
                "file": (
                    "locked.pdf",
                    make_aes256_encrypted_pdf_bytes("DirectSecret!99"),
                    "application/pdf",
                )
            },
        )

    assert prot_fail.status_code == 500
    assert unlock_fail.status_code == 500
    assert {p.resolve() for p in tmp_path.rglob("*") if p.is_file()} == files_before
    assert db_session.query(Document).count() == 1


def test_identical_user_and_owner_passwords_rejected_and_distinct_permissions_preserved(
    sec_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Reject identical user/owner passwords cleanly and confirm distinct passwords preserve restrictions."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(sec_client, "sec_distinct@example.com")
    src_doc = _upload_raw_pdf(
        sec_client, headers, "contract.pdf", make_text_pdf_bytes("Strict clause")
    )

    shared_secret = "IdenticalSecret!99"
    dup_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "user_password": shared_secret,
            "owner_password": shared_secret,
            "allow_printing": False,
            "allow_copying": False,
        },
    )
    assert dup_resp.status_code == 422
    assert "different" in dup_resp.text.lower()
    assert shared_secret not in dup_resp.text

    # Distinct user vs owner passwords strictly enforce user permission restrictions
    user_pw = "DistinctUser!101"
    owner_pw = "DistinctOwner!202"
    ok_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "user_password": user_pw,
            "owner_password": owner_pw,
            "allow_printing": False,
            "allow_copying": False,
            "allow_modifying": False,
            "allow_annotations": True,
        },
    )
    assert ok_resp.status_code == 201
    dl = sec_client.get(
        f"/api/v1/documents/{ok_resp.json()['document_id']}/download",
        headers=headers,
    )
    with pymupdf.open(stream=dl.content, filetype="pdf") as fitz_user:
        # User role (2) enforces restrictions; owner role (4) grants full access
        assert fitz_user.authenticate(user_pw) == 2
        assert bool(fitz_user.permissions & pymupdf.PDF_PERM_PRINT) is False
        assert bool(fitz_user.permissions & pymupdf.PDF_PERM_COPY) is False
        assert bool(fitz_user.permissions & pymupdf.PDF_PERM_MODIFY) is False
        assert bool(fitz_user.permissions & pymupdf.PDF_PERM_ANNOTATE) is True

    with pymupdf.open(stream=dl.content, filetype="pdf") as fitz_owner:
        assert fitz_owner.authenticate(owner_pw) == 4

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert shared_secret not in log_blob
    assert user_pw not in log_blob
    assert owner_pw not in log_blob


def _make_redact_source_pdf() -> bytes:
    """Create a 2-page PDF with text, image on page 1, and rotated (90 deg) page 2."""
    doc = pymupdf.open()
    try:
        # Page 1 (400x600): text tokens + embedded PNG image
        p1 = doc.new_page(width=400, height=600)
        p1.insert_text((40, 80), "Public Header", fontsize=14)
        p1.insert_text((40, 140), "SSN-999-00-1111 TopSecret", fontsize=14)
        p1.insert_text(
            (40, 200), "Token token myToken", fontsize=12
        )
        img = Image.new("RGB", (80, 60), (220, 38, 38))
        img_buf = io.BytesIO()
        img.save(img_buf, format="PNG")
        p1.insert_image(pymupdf.Rect(50, 300, 150, 380), stream=img_buf.getvalue())

        # Page 2 (400x600 pre-rotation -> rotated 90 deg -> visual 600x400):
        # Unrotated (40,540) becomes visual Top-Left; unrotated (40,60) becomes visual Top-Right.
        p2 = doc.new_page(width=400, height=600)
        p2.insert_text((40, 540), "KeepLeft", fontsize=14)
        p2.insert_text((40, 60), "RotateSecret", fontsize=14)
        p2.set_rotation(90)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def _make_metadata_pdf(*, with_metadata: bool) -> bytes:
    doc = pymupdf.open()
    try:
        page = doc.new_page(width=300, height=400)
        page.insert_text((40, 60), "Metadata Body", fontsize=12)
        if with_metadata:
            doc.set_metadata(
                {
                    "title": "Annual Secret Report",
                    "author": "Jane Analyst",
                    "subject": "Q4 Audit",
                    "keywords": "finance, audit",
                    "creator": "DocuMate Authoring",
                    "producer": "DocuMate Engine",
                    "creationDate": "D:20261218100000Z",
                    "modDate": "D:20261218120000Z",
                }
            )
            doc.set_xml_metadata(
                '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
                '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>'
                '<?xpacket end="w"?>'
            )
        else:
            doc.set_metadata({})
            doc.del_xml_metadata()
        return doc.tobytes(garbage=4, deflate=True)
    finally:
        doc.close()


def test_redact_auth_ownership_and_validation_rejections(
    sec_client: TestClient,
) -> None:
    """Enforce auth (401), ownership (404), coordinate/page bounds, and empty search rejections."""
    assert (
        sec_client.post(
            "/api/v1/security/redact",
            json={
                "document_id": str(uuid.uuid4()),
                "search_terms": ["Secret"],
            },
        ).status_code
        == 401
    )

    owner_headers = _auth_headers(sec_client, "red_owner@example.com")
    other_headers = _auth_headers(sec_client, "red_other@example.com")
    doc = _upload_raw_pdf(sec_client, owner_headers, "red.pdf", _make_redact_source_pdf())

    assert (
        sec_client.post(
            "/api/v1/security/redact",
            headers=other_headers,
            json={"document_id": doc["id"], "search_terms": ["TopSecret"]},
        ).status_code
        == 404
    )

    # Zero-area / out-of-range coordinates / empty target rejected (422)
    for bad_payload in (
        {"document_id": doc["id"], "rectangles": [], "search_terms": []},
        {
            "document_id": doc["id"],
            "rectangles": [
                {"page_number": 1, "x": 0.1, "y": 0.1, "width": 0.0, "height": 0.2}
            ],
        },
        {
            "document_id": doc["id"],
            "rectangles": [
                {"page_number": 1, "x": 0.8, "y": 0.1, "width": 0.3, "height": 0.2}
            ],
        },
        {
            "document_id": doc["id"],
            "search_terms": ["Public"],
            "fill_color": "black",
        },
    ):
        assert (
            sec_client.post(
                "/api/v1/security/redact", headers=owner_headers, json=bad_payload
            ).status_code
            == 422
        )

    # Invalid page number -> 400
    bad_page = sec_client.post(
        "/api/v1/security/redact",
        headers=owner_headers,
        json={
            "document_id": doc["id"],
            "rectangles": [
                {"page_number": 9, "x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}
            ],
        },
    )
    assert bad_page.status_code == 400

    # No-match search terms with no rectangles -> 400
    no_match = sec_client.post(
        "/api/v1/security/redact",
        headers=owner_headers,
        json={
            "document_id": doc["id"],
            "search_terms": ["NonExistentPhraseXYZ"],
        },
    )
    assert no_match.status_code == 400
    assert "No matching text" in no_match.json()["detail"]


def test_permanent_redaction_rectangles_text_search_images_and_rotated_page(
    sec_client: TestClient,
    db_session: Session,
) -> None:
    """Verify permanent text, image, and rotated-page redaction via PyMuPDF and SHA-256 original safety."""
    headers = _auth_headers(sec_client, "red_full@example.com")
    src_bytes = _make_redact_source_pdf()
    src_sha = hashlib.sha256(src_bytes).hexdigest()
    src_doc = _upload_raw_pdf(sec_client, headers, "sensitive.pdf", src_bytes)

    # 1. Text search with case_sensitive=True & whole_word=True ("Token" matches 1 of 3!)
    #    + Rectangle over image on Page 1 + Rectangle over "RotateSecret" on rotated Page 2
    resp = sec_client.post(
        "/api/v1/security/redact",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "rectangles": [
                # Page 1 image sits at (50,300)-(150,380) on 400x600 => x=0.1..0.4, y=0.48..0.66
                {"page_number": 1, "x": 0.1, "y": 0.48, "width": 0.3, "height": 0.18},
                # Page 2 rotated visual (600x400): RotateSecret sits in visual Top-Right (x=0.8..1.0, y=0.0..0.3)
                {"page_number": 2, "x": 0.80, "y": 0.0, "width": 0.20, "height": 0.30},
            ],
            "search_terms": ["TopSecret", "Token"],
            "case_sensitive": True,
            "whole_word": True,
            "fill_color": "#000000",
            "replacement_text": "REDACTED",
            "image_redaction_mode": "remove",
            "output_filename": "sensitive_redacted",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["redacted_filename"] == "sensitive_redacted.pdf"
    assert data["rectangles_applied"] == 2
    assert data["text_matches_found"] == 2
    assert data["pages_modified"] == 2
    assert data["images_removed"] is True

    persisted = db_session.get(Document, uuid.UUID(data["document_id"]))
    assert persisted is not None
    assert persisted.original_filename == "sensitive_redacted.pdf"

    dl = sec_client.get(
        f"/api/v1/documents/{data['document_id']}/download", headers=headers
    )
    assert dl.status_code == 200

    with pymupdf.open(stream=dl.content, filetype="pdf") as out_pdf:
        p1_txt = out_pdf[0].get_text()
        assert "Public Header" in p1_txt
        assert "SSN-999-00-1111" in p1_txt
        assert "TopSecret" not in p1_txt
        assert "REDACTED" in p1_txt
        # case_sensitive + whole_word removed "Token" but preserved "token" & "myToken"
        assert "token" in p1_txt
        assert "myToken" in p1_txt
        assert "Token " not in p1_txt
        # Intersecting image permanently removed
        assert len(out_pdf[0].get_images()) == 0

        p2_txt = out_pdf[1].get_text()
        assert "KeepLeft" in p2_txt
        assert "RotateSecret" not in p2_txt

    # Confirm via pypdf extraction too (no underlying hidden text stream!)
    pypdf_reader = PdfReader(io.BytesIO(dl.content))
    assert "TopSecret" not in pypdf_reader.pages[0].extract_text()
    assert "RotateSecret" not in pypdf_reader.pages[1].extract_text()

    # Original document untouched
    dl_orig = sec_client.get(
        f"/api/v1/documents/{src_doc['id']}/download", headers=headers
    )
    assert hashlib.sha256(dl_orig.content).hexdigest() == src_sha


def test_metadata_read_edit_strip_and_ownership(
    sec_client: TestClient,
) -> None:
    """Inspect existing/empty metadata, update fields preserving others, strip all Info/XMP, and enforce ownership."""
    owner_headers = _auth_headers(sec_client, "meta_owner@example.com")
    other_headers = _auth_headers(sec_client, "meta_other@example.com")

    rich_bytes = _make_metadata_pdf(with_metadata=True)
    rich_sha = hashlib.sha256(rich_bytes).hexdigest()
    rich_doc = _upload_raw_pdf(sec_client, owner_headers, "rich.pdf", rich_bytes)

    empty_doc = _upload_raw_pdf(
        sec_client, owner_headers, "empty_meta.pdf", _make_metadata_pdf(with_metadata=False)
    )

    # Auth & cross-user ownership checks
    assert (
        sec_client.get(
            f"/api/v1/security/documents/{rich_doc['id']}/metadata"
        ).status_code
        == 401
    )
    assert (
        sec_client.get(
            f"/api/v1/security/documents/{rich_doc['id']}/metadata",
            headers=other_headers,
        ).status_code
        == 404
    )
    assert (
        sec_client.post(
            f"/api/v1/security/documents/{rich_doc['id']}/metadata",
            headers=other_headers,
            json={"strip_all": True},
        ).status_code
        == 404
    )

    # 1. Read existing metadata including XMP
    get_rich = sec_client.get(
        f"/api/v1/security/documents/{rich_doc['id']}/metadata",
        headers=owner_headers,
    )
    assert get_rich.status_code == 200
    rich_meta = get_rich.json()
    assert rich_meta["title"] == "Annual Secret Report"
    assert rich_meta["author"] == "Jane Analyst"
    assert rich_meta["keywords"] == "finance, audit"
    assert rich_meta["has_xmp_metadata"] is True

    # 2. Read missing metadata safely
    get_empty = sec_client.get(
        f"/api/v1/security/documents/{empty_doc['id']}/metadata",
        headers=owner_headers,
    )
    assert get_empty.status_code == 200
    assert get_empty.json()["title"] == ""
    assert get_empty.json()["has_xmp_metadata"] is False

    # 3. Update selected fields while preserving unspecified fields
    upd_resp = sec_client.post(
        f"/api/v1/security/documents/{rich_doc['id']}/metadata",
        headers=owner_headers,
        json={
            "title": "Public Release Report",
            "keywords": "public, summary",
            "output_filename": "rich_updated",
        },
    )
    assert upd_resp.status_code == 201
    upd_data = upd_resp.json()
    assert upd_data["updated_filename"] == "rich_updated.pdf"
    assert upd_data["metadata"]["title"] == "Public Release Report"
    assert upd_data["metadata"]["keywords"] == "public, summary"
    assert upd_data["metadata"]["author"] == "Jane Analyst"
    assert upd_data["metadata"]["subject"] == "Q4 Audit"

    # 4. Strip all Info dictionary & XMP metadata
    strip_resp = sec_client.post(
        f"/api/v1/security/documents/{rich_doc['id']}/metadata",
        headers=owner_headers,
        json={"strip_all": True, "output_filename": "rich_stripped"},
    )
    assert strip_resp.status_code == 201
    strip_data = strip_resp.json()
    assert strip_data["stripped_all"] is True
    assert strip_data["metadata"]["title"] == ""
    assert strip_data["metadata"]["author"] == ""
    assert strip_data["metadata"]["producer"] == ""
    assert strip_data["metadata"]["has_xmp_metadata"] is False

    # Reopen stripped PDF bytes in both PyMuPDF and pypdf to confirm zero reintroduced metadata
    dl_strip = sec_client.get(
        f"/api/v1/documents/{strip_data['document_id']}/download",
        headers=owner_headers,
    )
    with pymupdf.open(stream=dl_strip.content, filetype="pdf") as clean_fitz:
        assert (clean_fitz.get_xml_metadata() or "") == ""
        for k in ("title", "author", "subject", "keywords", "creator", "producer"):
            assert (clean_fitz.metadata.get(k) or "") == ""
    clean_pypdf = PdfReader(io.BytesIO(dl_strip.content))
    assert not clean_pypdf.metadata

    # Control-char / empty-update validation (422)
    assert (
        sec_client.post(
            f"/api/v1/security/documents/{rich_doc['id']}/metadata",
            headers=owner_headers,
            json={"title": "Bad\x00Title"},
        ).status_code
        == 422
    )
    assert (
        sec_client.post(
            f"/api/v1/security/documents/{rich_doc['id']}/metadata",
            headers=owner_headers,
            json={},
        ).status_code
        == 422
    )

    # Original PDF metadata & SHA-256 unchanged
    dl_orig = sec_client.get(
        f"/api/v1/documents/{rich_doc['id']}/download", headers=owner_headers
    )
    assert hashlib.sha256(dl_orig.content).hexdigest() == rich_sha


def test_redact_and_metadata_db_failure_cleanup(
    sec_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """If DB persistence fails during redact or metadata update, output files are removed cleanly."""
    headers = _auth_headers(sec_client, "sec_t2_cleanup@example.com")
    src_doc = _upload_raw_pdf(
        sec_client, headers, "cleanup_t2.pdf", _make_redact_source_pdf()
    )

    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB failure"),
    ):
        red_fail = sec_client.post(
            "/api/v1/security/redact",
            headers=headers,
            json={"document_id": src_doc["id"], "search_terms": ["TopSecret"]},
        )
        meta_fail = sec_client.post(
            f"/api/v1/security/documents/{src_doc['id']}/metadata",
            headers=headers,
            json={"strip_all": True},
        )

    assert red_fail.status_code == 500
    assert meta_fail.status_code == 500
    assert {p.resolve() for p in tmp_path.rglob("*") if p.is_file()} == files_before
    assert db_session.query(Document).count() == 1


def _make_rotated_quadrant_pdf(rotation: int) -> bytes:
    """Create a 400x600 portrait PDF, insert 4 corner labels before rotation, then set /Rotate."""
    doc = pymupdf.open()
    try:
        page = doc.new_page(width=400, height=600)
        # Coordinates placed in pre-rotation mediabox space so each quadrant maps cleanly after rotation:
        # For /Rotate=90:  (40,60)->VisTR, (300,60)->VisBR, (40,540)->VisTL, (300,540)->VisBL
        # For /Rotate=270: (40,60)->VisBL, (300,60)->VisTL, (40,540)->VisBR, (300,540)->VisTR
        page.insert_text((40, 60), "QuadA", fontsize=12)
        page.insert_text((300, 60), "QuadB", fontsize=12)
        page.insert_text((40, 540), "QuadC", fontsize=12)
        page.insert_text((300, 540), "QuadD", fontsize=12)
        page.set_rotation(rotation)
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


@pytest.mark.parametrize(
    ("rotation", "removed_label", "kept_labels"),
    [
        (90, "QuadA", ("QuadB", "QuadC", "QuadD")),
        (270, "QuadD", ("QuadA", "QuadB", "QuadC")),
    ],
)
def test_rotated_page_normalized_rect_redacts_exact_visual_region_and_renders_correctly(
    sec_client: TestClient,
    rotation: int,
    removed_label: str,
    kept_labels: tuple[str, ...],
) -> None:
    """Verify normalized top-right box on /Rotate=90 and /Rotate=270 removes only targeted visual text and renders there."""
    headers = _auth_headers(sec_client, f"red_rot_{rotation}@example.com")
    src_doc = _upload_raw_pdf(
        sec_client,
        headers,
        f"rot_{rotation}.pdf",
        _make_rotated_quadrant_pdf(rotation),
    )

    # Target visual Top-Right region of the 600x400 rotated page: x=[0.80..1.0], y=[0.0..0.30] => px [480..600, 0..120]
    resp = sec_client.post(
        "/api/v1/security/redact",
        headers=headers,
        json={
            "document_id": src_doc["id"],
            "rectangles": [
                {
                    "page_number": 1,
                    "x": 0.80,
                    "y": 0.0,
                    "width": 0.20,
                    "height": 0.30,
                }
            ],
            "fill_color": "#dc2626",
        },
    )
    assert resp.status_code == 201

    dl = sec_client.get(
        f"/api/v1/documents/{resp.json()['document_id']}/download",
        headers=headers,
    )
    assert dl.status_code == 200

    with pymupdf.open(stream=dl.content, filetype="pdf") as out_pdf:
        out_page = out_pdf[0]
        assert out_page.rotation == rotation
        assert out_page.rect.width == pytest.approx(600.0, abs=0.1)
        assert out_page.rect.height == pytest.approx(400.0, abs=0.1)

        extracted = out_page.get_text()
        assert removed_label not in extracted
        for kept in kept_labels:
            assert kept in extracted

        # Render visual pixels at 72 DPI and verify the red redaction box appears strictly in visual top-right
        pix = out_page.get_pixmap(dpi=72, alpha=False)
        rendered = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        assert rendered.size == (600, 400)

        red_pixels = [
            (px, py)
            for px in range(0, 600, 5)
            for py in range(0, 400, 5)
            if rendered.getpixel((px, py))[0] > 200
            and rendered.getpixel((px, py))[1] < 50
        ]
        assert len(red_pixels) > 50
        min_x = min(pt[0] for pt in red_pixels)
        max_x = max(pt[0] for pt in red_pixels)
        min_y = min(pt[1] for pt in red_pixels)
        max_y = max(pt[1] for pt in red_pixels)
        assert 475 <= min_x <= 490
        assert max_x >= 590
        assert min_y <= 5
        assert 110 <= max_y <= 125


def _generate_pkcs12_bundle(
    *,
    common_name: str = "DocuMate Signer",
    passphrase: str = "SignSecret!123",
    valid_from_offset_days: int = -1,
    valid_to_offset_days: int = 30,
    allow_digital_signature: bool = True,
    include_private_key: bool = True,
) -> bytes:
    """Create a real local X.509 certificate and PKCS#12 (.p12) bundle for tests."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "DocuMate Test Org"),
            x509.NameAttribute(NameOID.COMMON_NAME, common_name),
        ]
    )
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now + timedelta(days=valid_from_offset_days))
        .not_valid_after(now + timedelta(days=valid_to_offset_days))
        .add_extension(
            x509.KeyUsage(
                digital_signature=allow_digital_signature,
                content_commitment=allow_digital_signature,
                key_encipherment=not allow_digital_signature,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(key, hashes.SHA256())
    )
    encryption = serialization.BestAvailableEncryption(passphrase.encode("utf-8"))
    if include_private_key:
        return pkcs12.serialize_key_and_certificates(
            b"signer", key, cert, None, encryption
        )
    # Truststore / public-cert-only PKCS#12 bundle without a private key
    return pkcs12.serialize_key_and_certificates(
        b"public-only", None, None, [cert], serialization.NoEncryption()
    )


def test_sign_pdf_invisible_and_preserve_original(
    sec_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Sign PDF cryptographically with PAdES, keep original untouched, and protect secrets."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(sec_client, "sig_basic@example.com")
    raw_pdf = make_text_pdf_bytes("Agreement Body Text")
    src_sha256 = hashlib.sha256(raw_pdf).hexdigest()
    src_doc = _upload_raw_pdf(sec_client, headers, "agreement.pdf", raw_pdf)

    passphrase = "TopSecretP12Password!42"
    p12_bytes = _generate_pkcs12_bundle(common_name="Alice Reviewer", passphrase=passphrase)

    sign_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={
            "document_id": src_doc["id"],
            "passphrase": passphrase,
            "field_name": "Reviewer_Sig_1",
            "reason": "Final contract approval",
            "location": "New York, NY",
            "output_filename": "agreement_signed.pdf",
        },
        files={"certificate": ("signer.p12", p12_bytes, "application/x-pkcs12")},
    )
    assert sign_resp.status_code == 201
    body = sign_resp.json()
    assert body["document_id"] != src_doc["id"]
    assert body["signed_filename"] == "agreement_signed.pdf"
    assert body["field_name"] == "Reviewer_Sig_1"
    assert body["cryptographic_signature"] is True
    assert body["has_visible_appearance"] is False
    assert "PAdES" in body["signature_format"]
    assert "Alice Reviewer" in body["signer_subject"]
    assert body["signature"]["cryptographically_valid"] is True
    assert body["signature"]["document_modified"] is False
    assert body["signature"]["trust_status"] == "untrusted"
    assert body["signature"]["reason"] == "Final contract approval"
    assert body["signature"]["location"] == "New York, NY"
    assert passphrase not in sign_resp.text

    # Original file must remain byte-for-byte identical
    orig_dl = sec_client.get(f"/api/v1/documents/{src_doc['id']}/download", headers=headers)
    assert orig_dl.status_code == 200
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha256

    # Signed file must download cleanly and report no private key material
    signed_dl = sec_client.get(
        f"/api/v1/documents/{body['document_id']}/download", headers=headers
    )
    assert signed_dl.status_code == 200
    assert signed_dl.content.startswith(b"%PDF-")

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert passphrase not in log_blob
    assert "PRIVATE KEY" not in log_blob


def test_sign_pdf_visible_appearance_and_rotated_page(sec_client: TestClient) -> None:
    """Apply visible signature box on rotated PDF and distinguish visual box from crypto status."""
    doc = pymupdf.open()
    try:
        p = doc.new_page(width=400, height=600)
        p.insert_text((72, 72), "Rotated Deed", fontsize=14)
        p.set_rotation(90)
        rot_pdf = doc.tobytes(deflate=True)
    finally:
        doc.close()

    headers = _auth_headers(sec_client, "sig_visible@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "rotated_deed.pdf", rot_pdf)
    p12_bytes = _generate_pkcs12_bundle(common_name="Bob Counsel", passphrase="VisiblePw!12")

    resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={
            "document_id": src_doc["id"],
            "passphrase": "VisiblePw!12",
            "field_name": "SealSig",
            "reason": "Executed",
            "visible_signature": "true",
            "visible_page": "1",
            "visible_x": "0.10",
            "visible_y": "0.10",
            "visible_width": "0.35",
            "visible_height": "0.20",
        },
        files={"certificate": ("counsel.pfx", p12_bytes, "application/x-pkcs12")},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["cryptographic_signature"] is True
    assert data["has_visible_appearance"] is True
    assert data["signature"]["has_visible_appearance"] is True
    assert data["signature"]["cryptographically_valid"] is True

    dl = sec_client.get(f"/api/v1/documents/{data['document_id']}/download", headers=headers)
    with pymupdf.open(stream=dl.content, filetype="pdf") as signed_fitz:
        widgets = list(signed_fitz[0].widgets())
        assert any(
            w.field_name == "SealSig" and w.rect.width > 50 and w.rect.height > 30
            for w in widgets
        )


def test_list_and_verify_multiple_incremental_signatures_and_trust_distinction(
    sec_client: TestClient,
) -> None:
    """Verify two sequential incremental signatures stay valid while self-signed cert remains untrusted."""
    headers = _auth_headers(sec_client, "sig_multi@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "multi.pdf", make_text_pdf_bytes())

    p12_first = _generate_pkcs12_bundle(common_name="Signer First", passphrase="FirstPw!1")
    p12_second = _generate_pkcs12_bundle(common_name="Signer Second", passphrase="SecondPw!2")

    s1 = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "FirstPw!1", "field_name": "SigOne"},
        files={"certificate": ("first.p12", p12_first, "application/x-pkcs12")},
    )
    assert s1.status_code == 201
    doc1_id = s1.json()["document_id"]

    # Second signature applied incrementally on top of the first signed document
    s2 = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": doc1_id, "passphrase": "SecondPw!2", "field_name": "SigTwo"},
        files={"certificate": ("second.p12", p12_second, "application/x-pkcs12")},
    )
    assert s2.status_code == 201
    doc2_id = s2.json()["document_id"]

    listed = sec_client.get(f"/api/v1/security/documents/{doc2_id}/signatures", headers=headers)
    assert listed.status_code == 200
    l_data = listed.json()
    assert l_data["has_signatures"] is True
    assert l_data["signature_count"] == 2
    assert {item["field_name"] for item in l_data["signatures"]} == {"SigOne", "SigTwo"}

    verified = sec_client.post(
        "/api/v1/security/verify", headers=headers, json={"document_id": doc2_id}
    )
    assert verified.status_code == 200
    v_data = verified.json()
    assert v_data["signature_count"] == 2
    assert v_data["all_cryptographically_valid"] is True
    assert v_data["any_document_modified"] is False
    assert v_data["all_trusted"] is False
    assert v_data["overall_status"] == "cryptographically_valid_untrusted"
    for item in v_data["signatures"]:
        assert item["is_self_signed"] is True
        assert item["trust_status"] == "untrusted"


def test_verify_detects_byte_tampering_and_post_sign_incremental_modification(
    sec_client: TestClient,
) -> None:
    """Verify both raw signed-byte alteration and unauthorized incremental edits fail integrity checks."""
    # Uncompressed PDF allows mutating exact signed content bytes while preserving PDF syntax offsets
    doc = pymupdf.open()
    try:
        p = doc.new_page(width=400, height=600)
        p.insert_text((72, 72), "PayAmountUSD=1000", fontsize=14)
        doc.set_metadata({"title": "TamperMarker1000"})
        plain_pdf = doc.tobytes(deflate=False)
    finally:
        doc.close()

    headers = _auth_headers(sec_client, "sig_tamper@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "invoice.pdf", plain_pdf)
    p12_bytes = _generate_pkcs12_bundle(common_name="CFO Signer", passphrase="CfoSecret!1")

    sign_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "CfoSecret!1", "field_name": "CFOSig"},
        files={"certificate": ("cfo.p12", p12_bytes, "application/x-pkcs12")},
    )
    assert sign_resp.status_code == 201
    signed_bytes = sec_client.get(
        f"/api/v1/documents/{sign_resp.json()['document_id']}/download",
        headers=headers,
    ).content

    # 1. Raw byte modification inside signed byte range
    marker = b"TamperMarker1000"
    idx = signed_bytes.find(marker)
    assert idx != -1
    byte_tampered = signed_bytes[:idx] + b"TamperMarker9999" + signed_bytes[idx + len(marker) :]
    tampered_doc = _upload_raw_pdf(sec_client, headers, "byte_tampered.pdf", byte_tampered)

    ver_byte = sec_client.post(
        "/api/v1/security/verify", headers=headers, json={"document_id": tampered_doc["id"]}
    )
    assert ver_byte.status_code == 200
    vb = ver_byte.json()
    assert vb["all_cryptographically_valid"] is False
    assert vb["any_document_modified"] is True
    assert vb["overall_status"] == "invalid"
    assert vb["signatures"][0]["cryptographically_valid"] is False
    assert vb["signatures"][0]["document_modified"] is True

    # 2. Unauthorized incremental revision modification after signing
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
        tf.write(signed_bytes)
        tmp_pdf_path = Path(tf.name)
    try:
        with pymupdf.open(str(tmp_pdf_path)) as mod_doc:
            mod_doc[0].insert_text((72, 140), "Unauthorized Addendum", fontsize=12)
            mod_doc.save(str(tmp_pdf_path), incremental=True, encryption=pymupdf.PDF_ENCRYPT_KEEP)
        inc_tampered = tmp_pdf_path.read_bytes()
    finally:
        tmp_pdf_path.unlink(missing_ok=True)

    inc_doc = _upload_raw_pdf(sec_client, headers, "inc_tampered.pdf", inc_tampered)
    ver_inc = sec_client.post(
        "/api/v1/security/verify", headers=headers, json={"document_id": inc_doc["id"]}
    )
    assert ver_inc.status_code == 200
    vi = ver_inc.json()
    assert vi["all_cryptographically_valid"] is True
    assert vi["any_document_modified"] is True
    assert vi["overall_status"] == "modified_after_signing"


def test_sign_validation_errors_passphrase_cert_and_fields(
    sec_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Reject wrong passphrase, bad/missing-key/expired/non-signing certs, duplicate fields, and encrypted PDFs."""
    caplog.set_level(logging.INFO)
    headers = _auth_headers(sec_client, "sig_errors@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "err_base.pdf", make_text_pdf_bytes())

    valid_p12 = _generate_pkcs12_bundle(passphrase="CorrectPass!1")
    wrong_pw = "TotallyWrongPass!999"

    # Wrong passphrase
    bad_pw_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": wrong_pw},
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert bad_pw_resp.status_code == 400
    assert wrong_pw not in bad_pw_resp.text

    # Corrupted PKCS#12 file
    bad_bundle = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AnyPassword!1"},
        files={"certificate": ("corrupt.p12", b"not-asn1-pkcs12", "application/x-pkcs12")},
    )
    assert bad_bundle.status_code == 400

    # Unsupported certificate file extension
    bad_ext = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AnyPassword!1"},
        files={"certificate": ("cert.pem", valid_p12, "application/x-pem-file")},
    )
    assert bad_ext.status_code == 400

    # PKCS#12 missing private key
    no_key_p12 = _generate_pkcs12_bundle(passphrase="Ignored!1", include_private_key=False)
    no_key_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "Ignored!1"},
        files={"certificate": ("public_only.p12", no_key_p12, "application/x-pkcs12")},
    )
    assert no_key_resp.status_code == 400

    # Expired certificate
    expired_p12 = _generate_pkcs12_bundle(
        passphrase="Expired!1", valid_from_offset_days=-30, valid_to_offset_days=-1
    )
    expired_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "Expired!1"},
        files={"certificate": ("expired.p12", expired_p12, "application/x-pkcs12")},
    )
    assert expired_resp.status_code == 400
    assert "expired" in expired_resp.text.lower()

    # Certificate KeyUsage does not permit signing
    no_sign_p12 = _generate_pkcs12_bundle(passphrase="KeyEnc!1", allow_digital_signature=False)
    no_sign_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "KeyEnc!1"},
        files={"certificate": ("enc_only.p12", no_sign_p12, "application/x-pkcs12")},
    )
    assert no_sign_resp.status_code == 400

    # Duplicate signature field name
    first_sign = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={
            "document_id": src_doc["id"],
            "passphrase": "CorrectPass!1",
            "field_name": "UniqueField",
        },
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert first_sign.status_code == 201
    dup_field = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={
            "document_id": first_sign.json()["document_id"],
            "passphrase": "CorrectPass!1",
            "field_name": "UniqueField",
        },
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert dup_field.status_code == 400
    assert "already exists" in dup_field.text.lower()

    # Encrypted source PDF rejection
    prot_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={"document_id": src_doc["id"], "user_password": "LockBeforeSign!1"},
    )
    assert prot_resp.status_code == 201
    locked_sign = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": prot_resp.json()["document_id"], "passphrase": "CorrectPass!1"},
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert locked_sign.status_code == 400

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert wrong_pw not in log_blob


def test_unsigned_pdf_and_auth_ownership_and_db_cleanup_for_signatures(
    sec_client: TestClient,
    db_session: Session,
    tmp_path: Path,
) -> None:
    """Verify unsigned listing, 401 auth, 404 ownership isolation, and orphan cleanup on DB error."""
    owner_headers = _auth_headers(sec_client, "sig_owner@example.com")
    other_headers = _auth_headers(sec_client, "sig_other@example.com")
    src_doc = _upload_raw_pdf(sec_client, owner_headers, "plain.pdf", make_text_pdf_bytes())

    # Unsigned PDF inspection & verify
    list_unsigned = sec_client.get(
        f"/api/v1/security/documents/{src_doc['id']}/signatures",
        headers=owner_headers,
    )
    assert list_unsigned.status_code == 200
    assert list_unsigned.json()["has_signatures"] is False
    assert list_unsigned.json()["signature_count"] == 0

    ver_unsigned = sec_client.post(
        "/api/v1/security/verify", headers=owner_headers, json={"document_id": src_doc["id"]}
    )
    assert ver_unsigned.status_code == 200
    assert ver_unsigned.json()["overall_status"] == "unsigned"

    # Unauthenticated -> 401
    p12_bytes = _generate_pkcs12_bundle(passphrase="CleanupPw!1")
    assert (
        sec_client.get(f"/api/v1/security/documents/{src_doc['id']}/signatures").status_code
        == 401
    )
    assert (
        sec_client.post("/api/v1/security/verify", json={"document_id": src_doc["id"]}).status_code
        == 401
    )
    assert (
        sec_client.post(
            "/api/v1/security/sign",
            data={"document_id": src_doc["id"], "passphrase": "CleanupPw!1"},
            files={"certificate": ("c.p12", p12_bytes, "application/x-pkcs12")},
        ).status_code
        == 401
    )

    # Cross-user access -> 404
    assert (
        sec_client.get(
            f"/api/v1/security/documents/{src_doc['id']}/signatures",
            headers=other_headers,
        ).status_code
        == 404
    )
    assert (
        sec_client.post(
            "/api/v1/security/verify",
            headers=other_headers,
            json={"document_id": src_doc["id"]},
        ).status_code
        == 404
    )
    assert (
        sec_client.post(
            "/api/v1/security/sign",
            headers=other_headers,
            data={"document_id": src_doc["id"], "passphrase": "CleanupPw!1"},
            files={"certificate": ("c.p12", p12_bytes, "application/x-pkcs12")},
        ).status_code
        == 404
    )

    # DB persistence failure leaves zero orphaned storage files
    files_before = {p.resolve() for p in tmp_path.rglob("*") if p.is_file()}
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("Simulated DB error during signing"),
    ):
        db_fail = sec_client.post(
            "/api/v1/security/sign",
            headers=owner_headers,
            data={"document_id": src_doc["id"], "passphrase": "CleanupPw!1"},
            files={"certificate": ("c.p12", p12_bytes, "application/x-pkcs12")},
        )
    assert db_fail.status_code == 500
    assert {p.resolve() for p in tmp_path.rglob("*") if p.is_file()} == files_before
    assert db_session.query(Document).count() == 1


def _build_p12_for_key(
    key: object,
    *,
    common_name: str,
    passphrase: str = "AlgTest!123",
    cert_hash: hashes.HashAlgorithm | None = None,
) -> bytes:
    """Serialize an arbitrary private key + self-signed cert into PKCS#12 for policy tests."""
    subject = issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    now = datetime.now(timezone.utc)
    sign_hash = hashes.SHA256() if cert_hash is None else cert_hash
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())  # type: ignore[attr-defined]
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=30))
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=True,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(key, sign_hash)  # type: ignore[arg-type]
    )
    return pkcs12.serialize_key_and_certificates(
        b"alg-key",
        key,  # type: ignore[arg-type]
        cert,
        None,
        serialization.BestAvailableEncryption(passphrase.encode("utf-8")),
    )


def test_signing_rejects_weak_rsa_weak_ec_dsa_and_weak_cert_hash_and_accepts_strong_rsa_and_ec(
    sec_client: TestClient,
) -> None:
    """Enforce >=2048-bit RSA, >=256-bit standard EC, reject weak/unsupported keys, and require SHA-256+."""
    headers = _auth_headers(sec_client, "sig_crypto_policy@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "policy.pdf", make_text_pdf_bytes())

    # 1. Reject 1024-bit RSA key
    weak_rsa_p12 = _build_p12_for_key(
        rsa.generate_private_key(public_exponent=65537, key_size=1024),
        common_name="Weak RSA 1024",
    )
    r_weak_rsa = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123"},
        files={"certificate": ("weak_rsa.p12", weak_rsa_p12, "application/x-pkcs12")},
    )
    assert r_weak_rsa.status_code == 400
    assert "2048" in r_weak_rsa.text

    # 2. Reject weak EC curve below 256 bits (SECP192R1)
    weak_ec_p12 = _build_p12_for_key(
        ec.generate_private_key(ec.SECP192R1()),
        common_name="Weak EC 192",
    )
    r_weak_ec = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123"},
        files={"certificate": ("weak_ec.p12", weak_ec_p12, "application/x-pkcs12")},
    )
    assert r_weak_ec.status_code == 400
    assert "256" in r_weak_ec.text

    # 3. Reject unsupported/deprecated DSA private key algorithm
    dsa_p12 = _build_p12_for_key(
        dsa.generate_private_key(key_size=2048),
        common_name="Deprecated DSA",
    )
    r_dsa = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123"},
        files={"certificate": ("dsa.p12", dsa_p12, "application/x-pkcs12")},
    )
    assert r_dsa.status_code == 400

    # 4. Reject unsupported EC curve (secp256k1) and unsupported Ed448 key algorithm
    secp256k1_p12 = _build_p12_for_key(
        ec.generate_private_key(ec.SECP256K1()),
        common_name="Unsupported Curve SECP256K1",
    )
    r_k1 = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123"},
        files={"certificate": ("k1.p12", secp256k1_p12, "application/x-pkcs12")},
    )
    assert r_k1.status_code == 400

    ed448_key = ed448.Ed448PrivateKey.generate()
    ed448_subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Unsupported Ed448")])
    now_utc = datetime.now(timezone.utc)
    ed448_cert = (
        x509.CertificateBuilder()
        .subject_name(ed448_subject)
        .issuer_name(ed448_subject)
        .public_key(ed448_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now_utc - timedelta(days=1))
        .not_valid_after(now_utc + timedelta(days=30))
        .sign(ed448_key, None)
    )
    ed448_p12 = pkcs12.serialize_key_and_certificates(
        b"ed448",
        ed448_key,
        ed448_cert,
        None,
        serialization.BestAvailableEncryption(b"AlgTest!123"),
    )
    r_ed448 = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123"},
        files={"certificate": ("ed448.p12", ed448_p12, "application/x-pkcs12")},
    )
    assert r_ed448.status_code == 400

    # 5. Accept valid 2048-bit RSA certificate and confirm SHA-256+ digest
    rsa_2048_p12 = _build_p12_for_key(
        rsa.generate_private_key(public_exponent=65537, key_size=2048),
        common_name="Valid RSA 2048",
    )
    r_rsa_ok = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AlgTest!123", "field_name": "Rsa2048Sig"},
        files={"certificate": ("rsa2048.p12", rsa_2048_p12, "application/x-pkcs12")},
    )
    assert r_rsa_ok.status_code == 201
    rsa_sig = r_rsa_ok.json()["signature"]
    assert rsa_sig["cryptographically_valid"] is True
    assert rsa_sig["digest_algorithm"] in {"sha256", "sha384", "sha512"}

    # 6. Accept modern EC certificates (P-256 and P-384) and confirm SHA-256+ digest
    for field_id, curve, expected_digest in [
        ("EcP256Sig", ec.SECP256R1(), "sha256"),
        ("EcP384Sig", ec.SECP384R1(), "sha384"),
    ]:
        ec_p12 = _build_p12_for_key(
            ec.generate_private_key(curve),
            common_name=f"Valid EC {curve.name}",
        )
        r_ec_ok = sec_client.post(
            "/api/v1/security/sign",
            headers=headers,
            data={"document_id": src_doc["id"], "passphrase": "AlgTest!123", "field_name": field_id},
            files={"certificate": (f"{field_id}.p12", ec_p12, "application/x-pkcs12")},
        )
        assert r_ec_ok.status_code == 201
        ec_data = r_ec_ok.json()
        assert ec_data["signature"]["cryptographically_valid"] is True
        assert ec_data["signature"]["digest_algorithm"] == expected_digest
        assert "ecdsa" in (ec_data["signature"]["signature_algorithm"] or "").lower()

        ver_resp = sec_client.post(
            "/api/v1/security/verify",
            headers=headers,
            json={"document_id": ec_data["document_id"]},
        )
        assert ver_resp.status_code == 200
        assert ver_resp.json()["all_cryptographically_valid"] is True
        assert ver_resp.json()["signatures"][0]["digest_algorithm"] in {
            "sha256",
            "sha384",
            "sha512",
        }


def test_security_audit_path_traversal_oversized_nan_and_colon_filenames_rejected(
    sec_client: TestClient,
) -> None:
    """Reject traversal, null-byte, colon drive filenames, oversized PKCS#12, and NaN/Inf inputs."""
    headers = _auth_headers(sec_client, "audit_inputs@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "audit.pdf", make_text_pdf_bytes())
    valid_p12 = _generate_pkcs12_bundle(passphrase="AuditPass!1")

    # 1. Traversal & unsafe certificate upload filenames
    for bad_cert_name in ("../../evil.p12", "C:drive.p12", "subdir\\cert.pfx", "null\x00.p12"):
        r_cert = sec_client.post(
            "/api/v1/security/sign",
            headers=headers,
            data={"document_id": src_doc["id"], "passphrase": "AuditPass!1"},
            files={"certificate": (bad_cert_name, valid_p12, "application/x-pkcs12")},
        )
        assert r_cert.status_code == 400

    # 2. Traversal / Windows colon smuggling in output_filename
    for bad_out in ("../escaped.pdf", "C:ads.pdf", "dir\\out.pdf", "bad\x00.pdf"):
        r_out = sec_client.post(
            "/api/v1/security/protect",
            headers=headers,
            json={
                "document_id": src_doc["id"],
                "user_password": "SafeOutPass!1",
                "output_filename": bad_out,
            },
        )
        assert r_out.status_code == 400

    # 3. Oversized PKCS#12 bundle (> 5 MB) rejected with 413
    oversized_p12 = b"0" * (5 * 1024 * 1024 + 128)
    r_big_p12 = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "AuditPass!1"},
        files={"certificate": ("huge.p12", oversized_p12, "application/x-pkcs12")},
    )
    assert r_big_p12.status_code == 413

    # 4. Whitespace-only passphrase, NaN/Inf/out-of-bounds visible signature box, and invalid UUIDs -> 422
    r_ws_pw = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={"document_id": src_doc["id"], "passphrase": "   "},
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert r_ws_pw.status_code == 422

    r_nan = sec_client.post(
        "/api/v1/security/sign",
        headers=headers,
        data={
            "document_id": src_doc["id"],
            "passphrase": "AuditPass!1",
            "visible_signature": "true",
            "visible_page": "1",
            "visible_x": "nan",
            "visible_y": "0.1",
            "visible_width": "0.2",
            "visible_height": "0.2",
        },
        files={"certificate": ("valid.p12", valid_p12, "application/x-pkcs12")},
    )
    assert r_nan.status_code == 422

    assert (
        sec_client.get(
            "/api/v1/security/documents/not-a-valid-uuid/metadata",
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        sec_client.get(
            "/api/v1/security/documents/not-a-valid-uuid/signatures",
            headers=headers,
        ).status_code
        == 422
    )


def test_security_audit_unexpected_exceptions_sanitized_aes256_verified_and_custom_meta_stripped(
    sec_client: TestClient,
    tmp_path: Path,
) -> None:
    """Confirm internal library crashes do not leak internals, AES-256 trailer is enforced, and custom Info keys strip cleanly."""
    headers = _auth_headers(sec_client, "audit_exceptions@example.com")
    src_doc = _upload_raw_pdf(sec_client, headers, "base_audit.pdf", make_text_pdf_bytes())

    # 1. Verify /Encrypt trailer dictionary literally enforces AES-256 (/V=5, /Length=256)
    prot_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=headers,
        json={"document_id": src_doc["id"], "user_password": "VerifyAes256!1"},
    )
    assert prot_resp.status_code == 201
    prot_dl = sec_client.get(
        f"/api/v1/documents/{prot_resp.json()['document_id']}/download",
        headers=headers,
    )
    reader = PdfReader(io.BytesIO(prot_dl.content))
    enc_dict = reader.trailer["/Encrypt"].get_object()
    assert enc_dict.get("/V") == 5
    assert enc_dict.get("/Length") == 256

    # 2. Unexpected parser/signer runtime failure returns sanitized 400 without exposing internals
    internal_marker = "INTERNAL_SECRET_DIAGNOSTIC_TOKEN_XYZ"
    with patch(
        "app.services.pdf_security_service.PdfReader.decrypt",
        side_effect=RuntimeError(internal_marker),
    ):
        unlock_err = sec_client.post(
            "/api/v1/security/unlock",
            headers=headers,
            data={"document_id": prot_resp.json()["document_id"], "password": "VerifyAes256!1"},
        )
    assert unlock_err.status_code == 400
    assert internal_marker not in unlock_err.text

    valid_p12 = _generate_pkcs12_bundle(passphrase="SignAudit!1")
    with patch(
        "pyhanko.sign.signers.PdfSigner.async_sign_pdf",
        side_effect=RuntimeError(internal_marker),
    ):
        sign_err = sec_client.post(
            "/api/v1/security/sign",
            headers=headers,
            data={"document_id": src_doc["id"], "passphrase": "SignAudit!1"},
            files={"certificate": ("c.p12", valid_p12, "application/x-pkcs12")},
        )
    assert sign_err.status_code == 400
    assert internal_marker not in sign_err.text

    # 3. Custom Info keys + XMP are completely wiped when strip_all=true
    custom_writer = PdfWriter()
    custom_writer.append(PdfReader(io.BytesIO(make_text_pdf_bytes("Clean Body"))))
    custom_writer.add_metadata({"/CompanySecret": "InternalProjectApollo", "/Title": "SensitiveTitle"})
    custom_buf = io.BytesIO()
    custom_writer.write(custom_buf)
    custom_doc = _upload_raw_pdf(sec_client, headers, "custom_meta.pdf", custom_buf.getvalue())

    strip_resp = sec_client.post(
        f"/api/v1/security/documents/{custom_doc['id']}/metadata",
        headers=headers,
        json={"strip_all": True},
    )
    assert strip_resp.status_code == 201
    stripped_dl = sec_client.get(
        f"/api/v1/documents/{strip_resp.json()['document_id']}/download",
        headers=headers,
    )
    assert b"InternalProjectApollo" not in stripped_dl.content
    assert b"SensitiveTitle" not in stripped_dl.content
    assert list((PdfReader(io.BytesIO(stripped_dl.content)).metadata or {}).keys()) == []

    # 4. Production wildcard CORS origin is stripped safely & no .tmp files remain in storage
    prod_settings = Settings(
        ENVIRONMENT="production",
        ALLOWED_ORIGINS="*, https://app.documate.ai, http://localhost:5173",
    )
    assert "*" not in prod_settings.cors_origins
    assert prod_settings.cors_origins == ["https://app.documate.ai", "http://localhost:5173"]
    assert list(tmp_path.rglob("*.tmp")) == []


def test_phase9_cross_feature_security_pipeline_and_encrypted_rejection(
    sec_client: TestClient,
) -> None:
    """Verify chained Protect -> Unlock -> Redact -> Metadata -> Sign -> Verify & encrypted downstream rejection."""
    owner_headers = _auth_headers(sec_client, "pipeline_owner@example.com")
    other_headers = _auth_headers(sec_client, "pipeline_other@example.com")

    doc = pymupdf.open()
    try:
        p = doc.new_page(width=400, height=600)
        p.insert_text((72, 80), "Public Clause", fontsize=12)
        p.insert_text((72, 140), "TOP_SECRET_VALUE", fontsize=12)
        doc.set_metadata({"title": "Pipeline Draft", "author": "Original Author"})
        src_bytes = doc.tobytes(deflate=True)
    finally:
        doc.close()

    src_sha256 = hashlib.sha256(src_bytes).hexdigest()
    src_doc = _upload_raw_pdf(sec_client, owner_headers, "pipeline.pdf", src_bytes)
    generated_ids: list[str] = [src_doc["id"]]

    # 1. Protect PDF -> encrypted output rejected by downstream security & compression/editing endpoints
    prot_resp = sec_client.post(
        "/api/v1/security/protect",
        headers=owner_headers,
        json={"document_id": src_doc["id"], "user_password": "PipeUser!1"},
    )
    assert prot_resp.status_code == 201
    prot_id = prot_resp.json()["document_id"]
    generated_ids.append(prot_id)

    assert (
        sec_client.post(
            "/api/v1/security/redact",
            headers=owner_headers,
            json={"document_id": prot_id, "search_terms": ["TOP_SECRET_VALUE"]},
        ).status_code
        == 400
    )
    assert (
        sec_client.get(
            f"/api/v1/security/documents/{prot_id}/metadata", headers=owner_headers
        ).status_code
        == 400
    )
    assert (
        sec_client.post(
            f"/api/v1/security/documents/{prot_id}/metadata",
            headers=owner_headers,
            json={"title": "Blocked"},
        ).status_code
        == 400
    )
    assert (
        sec_client.get(
            f"/api/v1/security/documents/{prot_id}/signatures", headers=owner_headers
        ).status_code
        == 400
    )
    assert (
        sec_client.post(
            "/api/v1/security/verify",
            headers=owner_headers,
            json={"document_id": prot_id},
        ).status_code
        == 400
    )
    assert (
        sec_client.post(
            "/api/v1/compression/compress",
            headers=owner_headers,
            json={"document_id": prot_id, "compression_level": "recommended"},
        ).status_code
        == 400
    )

    # 2. Unlock generated protected PDF -> verify readability
    unlock_resp = sec_client.post(
        "/api/v1/security/unlock",
        headers=owner_headers,
        data={"document_id": prot_id, "password": "PipeUser!1"},
    )
    assert unlock_resp.status_code == 201
    unlocked_id = unlock_resp.json()["document_id"]
    generated_ids.append(unlocked_id)
    unlocked_dl = sec_client.get(
        f"/api/v1/documents/{unlocked_id}/download", headers=owner_headers
    )
    with pymupdf.open(stream=unlocked_dl.content, filetype="pdf") as u_fitz:
        assert not u_fitz.needs_pass
        assert "TOP_SECRET_VALUE" in u_fitz[0].get_text()

    # 3. Redact with clean_metadata=True -> verify text removed & metadata stripped
    redact_resp = sec_client.post(
        "/api/v1/security/redact",
        headers=owner_headers,
        json={
            "document_id": unlocked_id,
            "search_terms": ["TOP_SECRET_VALUE"],
            "clean_metadata": True,
        },
    )
    assert redact_resp.status_code == 201
    redacted_id = redact_resp.json()["document_id"]
    generated_ids.append(redacted_id)

    redacted_dl = sec_client.get(
        f"/api/v1/documents/{redacted_id}/download", headers=owner_headers
    )
    with pymupdf.open(stream=redacted_dl.content, filetype="pdf") as r_fitz:
        page_text = r_fitz[0].get_text()
        assert "Public Clause" in page_text
        assert "TOP_SECRET_VALUE" not in page_text

    meta_after_redact = sec_client.get(
        f"/api/v1/security/documents/{redacted_id}/metadata", headers=owner_headers
    )
    assert meta_after_redact.status_code == 200
    assert meta_after_redact.json()["title"] == ""
    assert meta_after_redact.json()["has_xmp_metadata"] is False

    # 4. Sign redacted PDF -> list & verify signatures
    p12_bytes = _generate_pkcs12_bundle(common_name="Pipeline Signer", passphrase="PipeSign!1")
    sign_resp = sec_client.post(
        "/api/v1/security/sign",
        headers=owner_headers,
        data={"document_id": redacted_id, "passphrase": "PipeSign!1", "field_name": "PipeSig"},
        files={"certificate": ("pipe.p12", p12_bytes, "application/x-pkcs12")},
    )
    assert sign_resp.status_code == 201
    signed_id = sign_resp.json()["document_id"]
    generated_ids.append(signed_id)

    listed = sec_client.get(
        f"/api/v1/security/documents/{signed_id}/signatures", headers=owner_headers
    )
    assert listed.status_code == 200
    assert listed.json()["signature_count"] == 1
    assert listed.json()["signatures"][0]["field_name"] == "PipeSig"

    verified = sec_client.post(
        "/api/v1/security/verify",
        headers=owner_headers,
        json={"document_id": signed_id},
    )
    assert verified.status_code == 200
    assert verified.json()["overall_status"] == "cryptographically_valid_untrusted"
    assert verified.json()["all_cryptographically_valid"] is True
    assert verified.json()["any_document_modified"] is False
    assert verified.json()["all_trusted"] is False

    # 5. All generated document IDs are distinct, owned by owner_user, and original SHA-256 is unchanged
    assert len(set(generated_ids)) == len(generated_ids) == 5
    for doc_id in generated_ids:
        assert (
            sec_client.get(
                f"/api/v1/documents/{doc_id}/download", headers=other_headers
            ).status_code
            == 404
        )
    orig_dl = sec_client.get(
        f"/api/v1/documents/{src_doc['id']}/download", headers=owner_headers
    )
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha256



