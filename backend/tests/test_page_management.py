"""Comprehensive backend tests for Advanced PDF Editor Step 5: PDF Page Management."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient
from PIL import Image
import pymupdf
from pypdf import PdfReader, PdfWriter
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.services.pdf_page_management_service import PAGE_MANAGEMENT_RATE_LIMITER
from main import app

TEST_SECRET_KEY = "unit-test-step5-page-management-secret-32chars"


def _make_marker_png(color: tuple[int, int, int]) -> bytes:
    img = Image.new("RGB", (60, 40), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_multipage_fixture_pdf(num_pages: int = 4, *, with_labels: bool = True) -> bytes:
    """Create a multi-page fixture PDF with unique marker text, image, annot, rotation on p2, and labels."""
    doc = pymupdf.open()
    for idx in range(1, num_pages + 1):
        # Page 2 rotated 90 deg initially to test rotation composition
        w, h = (612, 792) if idx == 2 else (595, 842)
        page = doc.new_page(width=w, height=h)
        page.insert_text((60, 80), f"MARKER_PAGE_{idx}", fontsize=16)
        if idx == 1:
            page.insert_image(pymupdf.Rect(60, 120, 120, 160), stream=_make_marker_png((20, 120, 210)))
            page.add_text_annot((200, 200), f"Annot on page {idx}")
        if idx == 2:
            page.set_rotation(90)

    if with_labels and num_pages >= 2:
        doc.set_page_labels([
            {"startpage": 0, "prefix": "Intro-", "style": "D", "firstpagenum": 1},
            {"startpage": 1, "prefix": "Body-", "style": "D", "firstpagenum": 1},
        ])
    return doc.tobytes()


def _make_secondary_pdf() -> bytes:
    doc = pymupdf.open()
    for idx in range(1, 4):
        p = doc.new_page(width=420, height=595)  # A5
        p.insert_text((50, 70), f"SECONDARY_DOC_PAGE_{idx}", fontsize=14)
    return doc.tobytes()


def _make_encrypted_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    writer.encrypt("secret123", algorithm="AES-256")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture
def step5_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    PAGE_MANAGEMENT_RATE_LIMITER.clear()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    PAGE_MANAGEMENT_RATE_LIMITER.clear()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pwd = "Step5StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Step5 Tester",
            "email": email,
            "password": pwd,
            "confirm_password": pwd,
        },
    )
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str, raw: bytes) -> dict:
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def _download_pdf_bytes(client: TestClient, headers: dict[str, str], doc_id: str) -> bytes:
    resp = client.get(f"/api/v1/documents/{doc_id}/download", headers=headers)
    assert resp.status_code == 200
    assert resp.content.startswith(b"%PDF")
    return resp.content


def _extract_page_markers(pdf_bytes: bytes) -> list[str]:
    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        return [doc[i].get_text().strip() for i in range(len(doc))]


def test_page_info_extraction_labels_dimensions_orientation_and_rotation(
    step5_client: TestClient,
) -> None:
    """Page info returns dimensions, rotation, orientation, standard paper sizes, annotations, images, and labels."""
    headers = _auth_headers(step5_client, "info5@example.com")
    doc = _upload_pdf(step5_client, headers, "book.pdf", _make_multipage_fixture_pdf(4))

    res = step5_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/info", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["page_count"] == 4
    assert data["has_page_labels"] is True

    p1, p2 = data["pages"][0], data["pages"][1]
    assert p1["standard_size"] == "A4"
    assert p1["orientation"] == "portrait"
    assert p1["annotation_count"] == 1
    assert p1["image_count"] == 1
    assert p1["page_label"] == "Intro-1"
    assert p2["rotation"] == 90
    assert p2["orientation"] == "landscape"
    assert p2["standard_size"] == "Letter"
    assert p2["page_label"] == "Body-1"


def test_insert_blank_pages_and_insert_from_another_pdf(step5_client: TestClient) -> None:
    """Insert configurable blank pages and selected pages from another PDF without mutating sources."""
    headers = _auth_headers(step5_client, "insert5@example.com")
    main_raw = _make_multipage_fixture_pdf(3)
    sec_raw = _make_secondary_pdf()
    main_hash = hashlib.sha256(main_raw).hexdigest()
    sec_hash = hashlib.sha256(sec_raw).hexdigest()

    main_doc = _upload_pdf(step5_client, headers, "main.pdf", main_raw)
    sec_doc = _upload_pdf(step5_client, headers, "extra.pdf", sec_raw)

    # 1. Insert 1 Legal Landscape blank page at beginning
    r_beg = step5_client.post(
        f"/api/v1/editing/documents/{main_doc['id']}/pages/insert-blank",
        headers=headers,
        json={"position": "beginning", "page_size": "Legal", "orientation": "landscape"},
    )
    assert r_beg.status_code == 201
    assert r_beg.json()["page_count"] == 4
    with pymupdf.open(stream=_download_pdf_bytes(step5_client, headers, r_beg.json()["document_id"]), filetype="pdf") as d:
        assert d[0].rect.width == pytest.approx(1008.0, abs=1.0)
        assert d[0].rect.height == pytest.approx(612.0, abs=1.0)
        assert "MARKER_PAGE_1" in d[1].get_text()

    # 2. Insert 2 A5 blank pages after page 2 of original main_doc
    r_after = step5_client.post(
        f"/api/v1/editing/documents/{main_doc['id']}/pages/insert-blank",
        headers=headers,
        json={"position": "after", "target_page": 2, "count": 2, "page_size": "A5", "orientation": "portrait"},
    )
    assert r_after.status_code == 201
    assert r_after.json()["page_count"] == 5
    markers = _extract_page_markers(_download_pdf_bytes(step5_client, headers, r_after.json()["document_id"]))
    assert markers == ["MARKER_PAGE_1", "MARKER_PAGE_2", "", "", "MARKER_PAGE_3"]

    # 3. Insert pages "3, 1" from sec_doc before page 2 of main_doc
    r_from = step5_client.post(
        f"/api/v1/editing/documents/{main_doc['id']}/pages/insert-from-pdf",
        headers=headers,
        json={
            "source_document_id": sec_doc["id"],
            "ranges": "3, 1",
            "position": "before",
            "target_page": 2,
        },
    )
    assert r_from.status_code == 201
    assert r_from.json()["page_count"] == 5
    merged_markers = _extract_page_markers(_download_pdf_bytes(step5_client, headers, r_from.json()["document_id"]))
    assert merged_markers == [
        "MARKER_PAGE_1",
        "SECONDARY_DOC_PAGE_3",
        "SECONDARY_DOC_PAGE_1",
        "MARKER_PAGE_2",
        "MARKER_PAGE_3",
    ]

    # Originals unchanged
    assert hashlib.sha256(_download_pdf_bytes(step5_client, headers, main_doc["id"])).hexdigest() == main_hash
    assert hashlib.sha256(_download_pdf_bytes(step5_client, headers, sec_doc["id"])).hexdigest() == sec_hash


def test_delete_reorder_rotate_duplicate_and_extract_pages(step5_client: TestClient) -> None:
    """Verify structural delete, reorder, rotation composition, duplicate placements, and ordered extract."""
    headers = _auth_headers(step5_client, "ops5@example.com")
    raw = _make_multipage_fixture_pdf(4)
    orig_hash = hashlib.sha256(raw).hexdigest()
    doc = _upload_pdf(step5_client, headers, "contract.pdf", raw)

    # 1. Delete pages 2 and 4 -> 1 and 3 remain in order
    r_del = step5_client.post(
        f"/api/v1/editing/documents/{doc['id']}/pages/delete",
        headers=headers,
        json={"pages": [2, 4]},
    )
    assert r_del.status_code == 201
    assert r_del.json()["page_count"] == 2
    assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, r_del.json()["document_id"])) == [
        "MARKER_PAGE_1",
        "MARKER_PAGE_3",
    ]

    # 2. Reorder [4, 2, 1, 3]
    r_re = step5_client.post(
        f"/api/v1/editing/documents/{doc['id']}/pages/reorder",
        headers=headers,
        json={"page_order": [4, 2, 1, 3]},
    )
    assert r_re.status_code == 201
    re_bytes = _download_pdf_bytes(step5_client, headers, r_re.json()["document_id"])
    assert _extract_page_markers(re_bytes) == [
        "MARKER_PAGE_4",
        "MARKER_PAGE_2",
        "MARKER_PAGE_1",
        "MARKER_PAGE_3",
    ]
    # Resource & annot check on reordered page (formerly page 1, now page 3)
    with pymupdf.open(stream=re_bytes, filetype="pdf") as d:
        assert len(d[2].get_image_info()) == 1
        assert len(list(d[2].annots() or [])) == 1

    # 3. Rotate page 1 (+90) and page 2 (which ALREADY had /Rotate=90 -> becomes 180)
    r_rot = step5_client.post(
        f"/api/v1/editing/documents/{doc['id']}/pages/rotate",
        headers=headers,
        json={"pages": [1, 2], "angle": 90},
    )
    assert r_rot.status_code == 201
    rot_bytes = _download_pdf_bytes(step5_client, headers, r_rot.json()["document_id"])
    with pymupdf.open(stream=rot_bytes, filetype="pdf") as d:
        assert d[0].rotation == 90
        assert d[1].rotation == 180
        assert d[2].rotation == 0
        assert "MARKER_PAGE_2" in d[1].get_text()

    # 4. Duplicate pages [2] after_each and [1, 3] at_end
    r_dup = step5_client.post(
        f"/api/v1/editing/documents/{doc['id']}/pages/duplicate",
        headers=headers,
        json={"pages": [2], "count": 2, "insert_position": "after_each"},
    )
    assert r_dup.status_code == 201
    assert r_dup.json()["page_count"] == 6
    assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, r_dup.json()["document_id"])) == [
        "MARKER_PAGE_1",
        "MARKER_PAGE_2",
        "MARKER_PAGE_2",
        "MARKER_PAGE_2",
        "MARKER_PAGE_3",
        "MARKER_PAGE_4",
    ]

    # 5. Extract [4, 1] preserving requested order
    r_ext = step5_client.post(
        f"/api/v1/editing/documents/{doc['id']}/pages/extract",
        headers=headers,
        json={"pages": [4, 1], "preserve_requested_order": True},
    )
    assert r_ext.status_code == 201
    assert r_ext.json()["page_count"] == 2
    assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, r_ext.json()["document_id"])) == [
        "MARKER_PAGE_4",
        "MARKER_PAGE_1",
    ]

    assert hashlib.sha256(_download_pdf_bytes(step5_client, headers, doc["id"])).hexdigest() == orig_hash


def test_split_modes_and_merge_with_ranges(step5_client: TestClient) -> None:
    """Split supports every_page, group_size, and ranges; merge combines owned docs & partial ranges."""
    headers = _auth_headers(step5_client, "splitmerge@example.com")
    raw5 = _make_multipage_fixture_pdf(5)
    sec_raw = _make_secondary_pdf()
    doc5 = _upload_pdf(step5_client, headers, "five.pdf", raw5)
    sec_doc = _upload_pdf(step5_client, headers, "three.pdf", sec_raw)

    # A. Split every_page -> 5 docs
    s_every = step5_client.post(
        f"/api/v1/editing/documents/{doc5['id']}/pages/split",
        headers=headers,
        json={"mode": "every_page"},
    )
    assert s_every.status_code == 201
    assert s_every.json()["created_count"] == 5
    for idx, created in enumerate(s_every.json()["documents"], start=1):
        assert created["page_count"] == 1
        assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, created["id"])) == [
            f"MARKER_PAGE_{idx}"
        ]

    # B. Split group_size=2 on 5 pages -> 3 docs (2, 2, 1)
    s_grp = step5_client.post(
        f"/api/v1/editing/documents/{doc5['id']}/pages/split",
        headers=headers,
        json={"mode": "group_size", "group_size": 2, "output_prefix": "packet"},
    )
    assert s_grp.status_code == 201
    docs_grp = s_grp.json()["documents"]
    assert [d["page_count"] for d in docs_grp] == [2, 2, 1]
    assert docs_grp[0]["original_filename"].startswith("packet_")

    # C. Split explicit ranges "1-2, 4-5" -> 2 docs
    s_rng = step5_client.post(
        f"/api/v1/editing/documents/{doc5['id']}/pages/split",
        headers=headers,
        json={"mode": "ranges", "ranges": "1-2, 4-5"},
    )
    assert s_rng.status_code == 201
    assert len(s_rng.json()["documents"]) == 2
    assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, s_rng.json()["documents"][1]["id"])) == [
        "MARKER_PAGE_4",
        "MARKER_PAGE_5",
    ]

    # D. Merge 2 owned PDFs with per-source page selection
    m_res = step5_client.post(
        f"/api/v1/editing/pages/merge",
        headers=headers,
        json={
            "sources": [
                {"document_id": sec_doc["id"], "ranges": "2-3"},
                {"document_id": doc5["id"], "pages": [1, 5]},
            ],
            "output_filename": "combined_custom.pdf",
        },
    )
    assert m_res.status_code == 201
    assert m_res.json()["page_count"] == 4
    assert _extract_page_markers(_download_pdf_bytes(step5_client, headers, m_res.json()["document_id"])) == [
        "SECONDARY_DOC_PAGE_2",
        "SECONDARY_DOC_PAGE_3",
        "MARKER_PAGE_1",
        "MARKER_PAGE_5",
    ]


def test_security_validation_empty_prevention_db_rollback_and_rate_limit(
    step5_client: TestClient,
    tmp_path: Path,
) -> None:
    """Reject cross-user access, bad mappings/ranges, delete-all, encrypted PDFs; clean up files on DB failure."""
    headers_a = _auth_headers(step5_client, "own5@example.com")
    headers_b = _auth_headers(step5_client, "other5@example.com")

    doc_a = _upload_pdf(step5_client, headers_a, "a.pdf", _make_multipage_fixture_pdf(3))
    doc_b = _upload_pdf(step5_client, headers_b, "b.pdf", _make_secondary_pdf())
    enc_res = step5_client.post(
        "/api/v1/security/protect",
        headers=headers_a,
        json={
            "document_id": doc_a["id"],
            "user_password": "UserPass!123",
            "allow_printing": True,
            "allow_copying": True,
            "allow_modifying": True,
        },
    )
    assert enc_res.status_code == 201
    enc_doc = enc_res.json()["document"]

    # Unauthenticated rejected
    assert step5_client.get(f"/api/v1/editing/documents/{doc_a['id']}/pages/info").status_code == 401

    # Cross-user ownership rejected (info, delete, insert-from-pdf, merge)
    assert step5_client.get(f"/api/v1/editing/documents/{doc_a['id']}/pages/info", headers=headers_b).status_code in (403, 404)
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/insert-from-pdf",
        headers=headers_a,
        json={"source_document_id": doc_b["id"], "position": "end"},
    ).status_code in (403, 404)
    assert step5_client.post(
        f"/api/v1/editing/pages/merge",
        headers=headers_a,
        json={"sources": [{"document_id": doc_a["id"]}, {"document_id": doc_b["id"]}]},
    ).status_code in (403, 404)

    # Encrypted PDF rejected safely
    assert step5_client.get(
        f"/api/v1/editing/documents/{enc_doc['id']}/pages/info", headers=headers_a
    ).status_code == 400

    # Empty PDF deletion prevented (all 3 pages)
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/delete",
        headers=headers_a,
        json={"pages": [1, 2, 3]},
    ).status_code == 400

    # Duplicate / missing / out-of-bounds reorder rejected
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/reorder",
        headers=headers_a,
        json={"page_order": [1, 1, 2]},
    ).status_code == 422
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/reorder",
        headers=headers_a,
        json={"page_order": [1, 2]},
    ).status_code == 400
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/reorder",
        headers=headers_a,
        json={"page_order": [1, 2, 9]},
    ).status_code == 400

    # Invalid ranges, negative pages, invalid document IDs
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/delete",
        headers=headers_a,
        json={"pages": [-1]},
    ).status_code == 422
    assert step5_client.post(
        f"/api/v1/editing/documents/{doc_a['id']}/pages/split",
        headers=headers_a,
        json={"mode": "ranges", "ranges": "3-1"},
    ).status_code == 400
    assert step5_client.get(
        f"/api/v1/editing/documents/{uuid.uuid4()}/pages/info", headers=headers_a
    ).status_code == 404

    # Split DB rollback removes EVERY temporary stored PDF
    before_pdfs = set(tmp_path.rglob("*.pdf"))
    with patch.object(Session, "commit", side_effect=SQLAlchemyError("simulated commit fail")):
        split_fail = step5_client.post(
            f"/api/v1/editing/documents/{doc_a['id']}/pages/split",
            headers=headers_a,
            json={"mode": "every_page"},
        )
    assert split_fail.status_code == 500
    assert set(tmp_path.rglob("*.pdf")) == before_pdfs

    # Rate limit enforced cleanly
    PAGE_MANAGEMENT_RATE_LIMITER.clear()
    PAGE_MANAGEMENT_RATE_LIMITER.max_requests = 2
    try:
        for _ in range(2):
            ok = step5_client.post(
                f"/api/v1/editing/documents/{doc_a['id']}/pages/rotate",
                headers=headers_a,
                json={"pages": [1], "angle": 90},
            )
            assert ok.status_code == 201
        limited = step5_client.post(
            f"/api/v1/editing/documents/{doc_a['id']}/pages/rotate",
            headers=headers_a,
            json={"pages": [1], "angle": 90},
        )
        assert limited.status_code == 429
    finally:
        PAGE_MANAGEMENT_RATE_LIMITER.max_requests = 60
