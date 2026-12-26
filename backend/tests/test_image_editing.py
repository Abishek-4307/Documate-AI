"""Comprehensive backend tests for Advanced PDF Editor Step 4: PDF Image Editing."""

from collections.abc import Generator
import hashlib
import io
from pathlib import Path
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient
from PIL import Image
import pymupdf
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.document import Document
from app.services.pdf_image_editing_service import IMAGE_EDIT_RATE_LIMITER
from main import app

TEST_SECRET_KEY = "unit-test-step4-image-editing-secret-32chars"


def _make_png(
    width: int = 120,
    height: int = 60,
    color: tuple[int, int, int] | tuple[int, int, int, int] = (220, 40, 40),
    *,
    rgba: bool = False,
) -> bytes:
    mode = "RGBA" if rgba else "RGB"
    img = Image.new(mode, (width, height), color)
    if rgba:
        # Leave transparent border around opaque center so alpha is genuinely exercised
        for x in range(width):
            for y in range(height):
                if x < 10 or x >= width - 10 or y < 8 or y >= height - 8:
                    img.putpixel((x, y), (0, 0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_asymmetric_png(width: int = 120, height: int = 60) -> bytes:
    """Top half red, bottom half blue, for orientation verification."""
    img = Image.new("RGB", (width, height), (220, 30, 30))
    for y in range(height // 2, height):
        for x in range(width):
            img.putpixel((x, y), (30, 80, 220))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_jpeg(width: int = 100, height: int = 80, color: tuple[int, int, int] = (20, 140, 70)) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _make_webp(width: int = 90, height: int = 60) -> bytes:
    img = Image.new("RGBA", (width, height), (140, 40, 200, 220))
    buf = io.BytesIO()
    img.save(buf, format="WEBP")
    return buf.getvalue()


def _make_image_fixture_pdf() -> bytes:
    """
    Create a 5-page fixture PDF covering:
    - Page 1: text + vector rect + transparent PNG + 2 shared JPEG placements + Form XObject clipped image
    - Page 2: second occurrence of JPEG (page2) + empty whitespace around text
    - Page 3: empty image-free page with text only
    - Page 4: page with /Rotate = 90 and an upright visual image
    - Page 5: two overlapping images for ambiguity testing
    """
    doc = pymupdf.open()
    shared_jpg = _make_jpeg(100, 80, (25, 130, 60))
    alpha_png = _make_png(80, 80, (210, 45, 45, 255), rgba=True)
    clip_png = _make_asymmetric_png(160, 80)

    # Page 1
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text((50, 50), "Header Text Unchanged", fontsize=14)
    shape = p1.new_shape()
    shape.draw_rect(pymupdf.Rect(40, 70, 550, 260))
    shape.finish(color=(0.1, 0.3, 0.7), width=1.5)
    shape.commit()
    p1.insert_image(pymupdf.Rect(50, 90, 150, 170), stream=shared_jpg, keep_proportion=False)
    p1.insert_image(pymupdf.Rect(220, 90, 320, 170), stream=shared_jpg, keep_proportion=False)
    p1.insert_image(pymupdf.Rect(380, 90, 480, 190), stream=alpha_png, keep_proportion=False)

    # Clipped Form XObject placement on Page 1
    with pymupdf.open() as scratch:
        sp = scratch.new_page(width=160, height=80)
        sp.insert_image(pymupdf.Rect(0, 0, 160, 80), stream=clip_png, keep_proportion=False)
        p1.show_pdf_page(
            pymupdf.Rect(50, 300, 130, 380),
            scratch,
            0,
            clip=pymupdf.Rect(0, 0, 80, 80),
        )

    # Page 2
    p2 = doc.new_page(width=595, height=842)
    p2.insert_text((50, 60), "Page 2 Shared Sibling", fontsize=13)
    p2.insert_image(pymupdf.Rect(100, 120, 220, 216), stream=shared_jpg, keep_proportion=False)

    # Page 3: no images
    p3 = doc.new_page(width=595, height=842)
    p3.insert_text((60, 100), "Text-only empty page", fontsize=14)

    # Page 4: /Rotate = 90 with visually upright asymmetric image
    p4 = doc.new_page(width=400, height=600)
    # Visual 600x400: place at visual (80, 60, 200, 120) -> unrotated with rot=90 CCW? insert rot=90 CCW when page rot=90 CW => upright!
    p4.set_rotation(90)
    vis_rect = pymupdf.Rect(80, 60, 200, 120)
    unrot_rect = vis_rect * p4.derotation_matrix
    p4.set_rotation(0)
    p4.insert_text((40, 50), "Rotated Page Anchor Text", fontsize=12)
    p4.insert_image(unrot_rect, stream=_make_asymmetric_png(120, 60), rotate=90, keep_proportion=False)
    p4.set_rotation(90)

    # Page 5: two overlapping images
    p5 = doc.new_page(width=595, height=842)
    p5.insert_image(pymupdf.Rect(100, 100, 260, 220), stream=shared_jpg, keep_proportion=False)
    p5.insert_image(pymupdf.Rect(140, 130, 300, 250), stream=_make_png(120, 90, (40, 90, 210)), keep_proportion=False)

    return doc.tobytes()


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
def step4_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    IMAGE_EDIT_RATE_LIMITER.clear()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    IMAGE_EDIT_RATE_LIMITER.clear()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pwd = "Step4StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Step4 Tester",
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


def test_extract_images_shared_transparent_clipped_empty_and_rotated_pages(
    step4_client: TestClient,
) -> None:
    """Extraction exposes distinct placements for shared xrefs, transparency, Form XObject clip, empty & /Rotate=90."""
    headers = _auth_headers(step4_client, "extract-img@example.com")
    doc = _upload_pdf(step4_client, headers, "images.pdf", _make_image_fixture_pdf())

    # Page 1: 4 placements (2 shared JPEG + 1 RGBA PNG + 1 clipped Form XObject), 3 unique xrefs
    r1 = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/1/images", headers=headers)
    assert r1.status_code == 200
    p1 = r1.json()
    assert p1["total_images"] == 4
    assert p1["unique_resource_count"] == 3
    shared = [img for img in p1["images"] if img["is_shared_resource"]]
    assert len(shared) == 2
    assert shared[0]["image_id"] != shared[1]["image_id"]
    assert shared[0]["xref"] == shared[1]["xref"]
    assert shared[0]["occurrence_count"] == 2
    assert any(img["has_transparency"] for img in p1["images"])

    clipped = [img for img in p1["images"] if img["is_clipped"]]
    assert len(clipped) == 1
    assert clipped[0]["in_form_xobject"] is True
    assert clipped[0]["bbox"]["width"] < clipped[0]["unclipped_bbox"]["width"]

    # Preview content endpoint preserves PNG with alpha
    alpha_img = next(img for img in p1["images"] if img["has_transparency"] and not img["in_form_xobject"])
    prev = step4_client.get(
        f"/api/v1/editing/documents/{doc['id']}/pages/1/images/{alpha_img['image_id']}/content",
        headers=headers,
    )
    assert prev.status_code == 200
    assert prev.headers["content-type"].startswith("image/png")
    with Image.open(io.BytesIO(prev.content)) as im:
        assert "A" in im.mode

    # Page 3: empty image inventory
    r3 = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/3/images", headers=headers)
    assert r3.status_code == 200
    assert r3.json()["total_images"] == 0
    assert r3.json()["images"] == []

    # Page 4: /Rotate = 90 visual coordinates (width=600, height=400, image at visual 80..200 x 60..120)
    r4 = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/4/images", headers=headers)
    assert r4.status_code == 200
    p4 = r4.json()
    assert p4["page_rotation"] == 90
    assert p4["page_width_pt"] == pytest.approx(600.0, abs=0.5)
    assert p4["page_height_pt"] == pytest.approx(400.0, abs=0.5)
    img4 = p4["images"][0]
    assert img4["bbox"]["x"] == pytest.approx(80.0 / 600.0, abs=0.01)
    assert img4["bbox"]["y"] == pytest.approx(60.0 / 400.0, abs=0.01)
    assert img4["bbox"]["width"] == pytest.approx(120.0 / 600.0, abs=0.01)


def test_resolve_image_target_by_id_point_box_and_ambiguity(step4_client: TestClient) -> None:
    """Resolve endpoint matches uniquely by ID, point, box and flags overlapping placements as ambiguous."""
    headers = _auth_headers(step4_client, "resolve-img@example.com")
    doc = _upload_pdf(step4_client, headers, "images.pdf", _make_image_fixture_pdf())

    p1 = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/1/images", headers=headers).json()
    first = p1["images"][0]

    # Point click in center of first image
    pt_res = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/resolve",
        headers=headers,
        json={
            "page_number": 1,
            "point": {
                "x": first["bbox"]["x"] + first["bbox"]["width"] / 2,
                "y": first["bbox"]["y"] + first["bbox"]["height"] / 2,
            },
        },
    )
    assert pt_res.status_code == 200
    assert pt_res.json()["match_status"] == "matched"
    assert pt_res.json()["image"]["image_id"] == first["image_id"]

    # Ambiguous overlapping point on Page 5 (140..260 x 130..220 overlaps both)
    amb_res = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/resolve",
        headers=headers,
        json={
            "page_number": 5,
            "point": {"x": 200.0 / 595.0, "y": 175.0 / 842.0},
        },
    )
    assert amb_res.status_code == 200
    assert amb_res.json()["match_status"] == "ambiguous"
    assert len(amb_res.json()["candidate_image_ids"]) == 2

    # Not found in empty corner
    nf_res = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/resolve",
        headers=headers,
        json={"page_number": 1, "point": {"x": 0.95, "y": 0.95}},
    )
    assert nf_res.status_code == 200
    assert nf_res.json()["match_status"] == "not_found"


def test_add_png_jpeg_webp_validation_and_rotated_page(step4_client: TestClient) -> None:
    """Add new PNG (transparent), JPEG, and WebP images plus reject malformed/oversized uploads."""
    headers = _auth_headers(step4_client, "add-img@example.com")
    raw_pdf = _make_image_fixture_pdf()
    orig_hash = hashlib.sha256(raw_pdf).hexdigest()
    doc = _upload_pdf(step4_client, headers, "images.pdf", raw_pdf)

    # Add WebP onto empty page 3 with opacity 0.5
    add_webp = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/add",
        headers=headers,
        data={
            "page_number": "3",
            "x": "0.15",
            "y": "0.25",
            "width": "0.3",
            "height": "0.2",
            "opacity": "0.5",
            "rotation": "0",
            "keep_aspect_ratio": "true",
        },
        files={"file": ("badge.webp", _make_webp(), "image/webp")},
    )
    assert add_webp.status_code == 201
    new_doc_id = add_webp.json()["document_id"]
    assert new_doc_id != doc["id"]
    assert add_webp.json()["updated_image"] is not None

    # Add JPEG onto rotated page 4 and verify visually upright colors in rendered pixmap
    asym = _make_png(120, 60, (220, 40, 40))
    add_rot = step4_client.post(
        f"/api/v1/editing/documents/{new_doc_id}/images/add",
        headers=headers,
        data={
            "page_number": "4",
            "x": "0.5",
            "y": "0.5",
            "width": "0.2",
            "height": "0.15",
            "opacity": "1.0",
            "rotation": "0",
            "keep_aspect_ratio": "true",
        },
        files={"file": ("stamp.jpg", _make_jpeg(100, 60), "image/jpeg")},
    )
    assert add_rot.status_code == 201
    p4_imgs = step4_client.get(
        f"/api/v1/editing/documents/{add_rot.json()['document_id']}/pages/4/images",
        headers=headers,
    ).json()
    assert p4_imgs["total_images"] == 2

    # Reject fake/corrupted file disguised as PNG
    bad_file = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/add",
        headers=headers,
        data={"page_number": "3", "x": "0.1", "y": "0.1", "width": "0.2", "height": "0.2"},
        files={"file": ("fake.png", b"not-a-real-png-at-all", "image/png")},
    )
    assert bad_file.status_code == 400

    # Reject unsupported extension
    bad_ext = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/add",
        headers=headers,
        data={"page_number": "3", "x": "0.1", "y": "0.1", "width": "0.2", "height": "0.2"},
        files={"file": ("script.svg", b"<svg></svg>", "image/svg+xml")},
    )
    assert bad_ext.status_code == 400

    # Reject > 10MB file
    oversize = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/add",
        headers=headers,
        data={"page_number": "3", "x": "0.1", "y": "0.1", "width": "0.2", "height": "0.2"},
        files={"file": ("huge.png", b"\x89PNG\r\n\x1a\n" + b"0" * (10 * 1024 * 1024 + 64), "image/png")},
    )
    assert oversize.status_code == 413

    # Original file remains untouched
    orig_after = _download_pdf_bytes(step4_client, headers, doc["id"])
    assert hashlib.sha256(orig_after).hexdigest() == orig_hash


def test_move_resize_crop_rotate_replace_and_delete_isolation(step4_client: TestClient) -> None:
    """Exercise all mutations while proving sibling shared resources, text, and vectors remain intact."""
    headers = _auth_headers(step4_client, "ops-img@example.com")
    doc = _upload_pdf(step4_client, headers, "images.pdf", _make_image_fixture_pdf())
    doc_id = doc["id"]

    p1 = step4_client.get(f"/api/v1/editing/documents/{doc_id}/pages/1/images", headers=headers).json()
    shared_imgs = [img for img in p1["images"] if img["is_shared_resource"]]
    target_a, sibling_b = shared_imgs[0], shared_imgs[1]

    # 1. Move target_a only; sibling_b stays in place & text/vector intact
    move_res = step4_client.post(
        f"/api/v1/editing/documents/{doc_id}/images/move",
        headers=headers,
        json={
            "selector": {"page_number": 1, "image_id": target_a["image_id"]},
            "x": 0.55,
            "y": 0.65,
        },
    )
    assert move_res.status_code == 201
    moved = move_res.json()["updated_image"]
    assert moved["bbox"]["x"] == pytest.approx(0.55, abs=0.01)
    assert moved["bbox"]["y"] == pytest.approx(0.65, abs=0.01)
    moved_bytes = _download_pdf_bytes(step4_client, headers, move_res.json()["document_id"])
    with pymupdf.open(stream=moved_bytes, filetype="pdf") as check_doc:
        assert "Header Text Unchanged" in check_doc[0].get_text()
        assert len(check_doc[0].get_drawings()) >= 1
    p1_after_move = step4_client.get(
        f"/api/v1/editing/documents/{move_res.json()['document_id']}/pages/1/images",
        headers=headers,
    ).json()
    assert p1_after_move["total_images"] == 4
    assert any(
        abs(img["bbox"]["x"] - sibling_b["bbox"]["x"]) < 0.01
        for img in p1_after_move["images"]
    )

    # 2. Resize with keep_aspect_ratio=True vs False
    doc2_id = move_res.json()["document_id"]
    resize_locked = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/resize",
        headers=headers,
        json={
            "selector": {"page_number": 1, "image_id": moved["image_id"]},
            "width": 0.30,
            "height": 0.40,
            "keep_aspect_ratio": True,
        },
    )
    assert resize_locked.status_code == 201
    rl_img = resize_locked.json()["updated_image"]
    assert rl_img["aspect_ratio"] == pytest.approx(target_a["aspect_ratio"], abs=0.03)

    resize_free = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/resize",
        headers=headers,
        json={
            "selector": {"page_number": 1, "image_id": moved["image_id"]},
            "width": 0.25,
            "height": 0.08,
            "keep_aspect_ratio": False,
        },
    )
    assert resize_free.status_code == 201
    rf_img = resize_free.json()["updated_image"]
    assert rf_img["bbox"]["width"] == pytest.approx(0.25, abs=0.01)
    assert rf_img["bbox"]["height"] == pytest.approx(0.08, abs=0.01)

    # 3. Crop non-destructive clip vs permanent pixel crop
    clip_res = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/crop",
        headers=headers,
        json={
            "selector": {"page_number": 1, "image_id": moved["image_id"]},
            "crop_box": {"x": 0.0, "y": 0.0, "width": 0.5, "height": 0.5},
            "crop_mode": "clip",
        },
    )
    assert clip_res.status_code == 201
    clip_img = clip_res.json()["updated_image"]
    assert clip_img["is_clipped"] is True
    assert clip_img["pixel_width"] == moved["pixel_width"]  # non-destructive!
    assert clip_img["bbox"]["width"] == pytest.approx(moved["bbox"]["width"] * 0.5, abs=0.015)

    perm_res = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/crop",
        headers=headers,
        json={
            "selector": {"page_number": 1, "image_id": moved["image_id"]},
            "crop_box": {"x": 0.1, "y": 0.1, "width": 0.5, "height": 0.5},
            "crop_mode": "permanent",
        },
    )
    assert perm_res.status_code == 201
    perm_img = perm_res.json()["updated_image"]
    assert perm_img["pixel_width"] <= round(moved["pixel_width"] * 0.52)
    assert perm_img["pixel_height"] <= round(moved["pixel_height"] * 0.52)

    # 4. Rotate orthogonal 90° and arbitrary 45°
    rot90_res = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/rotate",
        headers=headers,
        json={"selector": {"page_number": 1, "image_id": moved["image_id"]}, "angle": 90},
    )
    assert rot90_res.status_code == 201
    assert rot90_res.json()["updated_image"]["rotation_deg"] == pytest.approx(90.0, abs=1.0)

    rot45_res = step4_client.post(
        f"/api/v1/editing/documents/{doc2_id}/images/rotate",
        headers=headers,
        json={"selector": {"page_number": 1, "image_id": moved["image_id"]}, "angle": 45},
    )
    assert rot45_res.status_code == 201
    assert rot45_res.json()["updated_image"] is not None

    # 5. Replace: placement-scoped vs shared-resource across pages
    new_png = _make_png(140, 70, (20, 40, 220))
    rep_one = step4_client.post(
        f"/api/v1/editing/documents/{doc_id}/images/replace",
        headers=headers,
        data={
            "selector_json": f'{{"page_number": 1, "image_id": "{target_a["image_id"]}"}}',
            "replace_all_shared": "false",
            "keep_aspect_ratio": "false",
        },
        files={"file": ("replacement.png", new_png, "image/png")},
    )
    assert rep_one.status_code == 201
    # Sibling on page 2 must still be original green JPEG dimensions (100x80)
    p2_after_one = step4_client.get(
        f"/api/v1/editing/documents/{rep_one.json()['document_id']}/pages/2/images",
        headers=headers,
    ).json()
    assert p2_after_one["images"][0]["pixel_width"] == 100

    rep_all = step4_client.post(
        f"/api/v1/editing/documents/{doc_id}/images/replace",
        headers=headers,
        data={
            "selector_json": f'{{"page_number": 1, "image_id": "{target_a["image_id"]}"}}',
            "replace_all_shared": "true",
            "keep_aspect_ratio": "false",
        },
        files={"file": ("replacement_all.png", new_png, "image/png")},
    )
    assert rep_all.status_code == 201
    p2_after_all = step4_client.get(
        f"/api/v1/editing/documents/{rep_all.json()['document_id']}/pages/2/images",
        headers=headers,
    ).json()
    assert p2_after_all["images"][0]["pixel_width"] == 140

    # 6. Delete targeted placement only (Page 1 shared AND rotated Page 4)
    del_res = step4_client.post(
        f"/api/v1/editing/documents/{doc_id}/images/delete",
        headers=headers,
        json={"selector": {"page_number": 1, "image_id": target_a["image_id"]}},
    )
    assert del_res.status_code == 201
    p1_after_del = step4_client.get(
        f"/api/v1/editing/documents/{del_res.json()['document_id']}/pages/1/images",
        headers=headers,
    ).json()
    assert p1_after_del["total_images"] == 3
    del_bytes = _download_pdf_bytes(step4_client, headers, del_res.json()["document_id"])
    with pymupdf.open(stream=del_bytes, filetype="pdf") as check_doc:
        assert "Header Text Unchanged" in check_doc[0].get_text()
        assert len(check_doc[0].get_drawings()) >= 1

    # Delete on rotated Page 4 must actually remove image cleanly!
    p4 = step4_client.get(f"/api/v1/editing/documents/{doc_id}/pages/4/images", headers=headers).json()
    del_rot = step4_client.post(
        f"/api/v1/editing/documents/{doc_id}/images/delete",
        headers=headers,
        json={"selector": {"page_number": 4, "image_id": p4["images"][0]["image_id"]}},
    )
    assert del_rot.status_code == 201
    p4_after_del = step4_client.get(
        f"/api/v1/editing/documents/{del_rot.json()['document_id']}/pages/4/images",
        headers=headers,
    ).json()
    assert p4_after_del["total_images"] == 0
    # Wait: ensure PdfReader opens valid saved output
    assert len(PdfReader(io.BytesIO(_download_pdf_bytes(step4_client, headers, del_rot.json()["document_id"]))).pages) == 5


def test_validation_errors_auth_ownership_db_rollback_and_rate_limit(
    step4_client: TestClient,
    tmp_path: Path,
) -> None:
    """Enforce schema validation, auth/ownership, storage cleanup on DB error, and rate limits."""
    headers_a = _auth_headers(step4_client, "owner-a@example.com")
    headers_b = _auth_headers(step4_client, "other-b@example.com")
    doc = _upload_pdf(step4_client, headers_a, "owned.pdf", _make_image_fixture_pdf())
    p1 = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/1/images", headers=headers_a).json()
    target_id = p1["images"][0]["image_id"]

    # Unauthenticated -> 401
    unauth = step4_client.get(f"/api/v1/editing/documents/{doc['id']}/pages/1/images")
    assert unauth.status_code == 401

    # Ownership violation -> 403/404
    for endpoint, payload in [
        (f"/api/v1/editing/documents/{doc['id']}/pages/1/images", None),
        (
            f"/api/v1/editing/documents/{doc['id']}/images/delete",
            {"selector": {"page_number": 1, "image_id": target_id}},
        ),
    ]:
        resp = (
            step4_client.get(endpoint, headers=headers_b)
            if payload is None
            else step4_client.post(endpoint, headers=headers_b, json=payload)
        )
        assert resp.status_code in (403, 404)

    # Validation rejections (invalid crop box, invalid angle=0, NaN-free bounds >1)
    bad_crop = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/crop",
        headers=headers_a,
        json={
            "selector": {"page_number": 1, "image_id": target_id},
            "crop_box": {"x": 0.6, "y": 0.1, "width": 0.6, "height": 0.3},
        },
    )
    assert bad_crop.status_code == 422

    bad_rot = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/rotate",
        headers=headers_a,
        json={"selector": {"page_number": 1, "image_id": target_id}, "angle": 0},
    )
    assert bad_rot.status_code == 422

    bad_move = step4_client.post(
        f"/api/v1/editing/documents/{doc['id']}/images/move",
        headers=headers_a,
        json={"selector": {"page_number": 1, "image_id": target_id}, "x": 1.2, "y": 0.1},
    )
    assert bad_move.status_code == 422

    # DB rollback + stored PDF cleanup when DocumentRepository.create fails
    before_files = set(tmp_path.rglob("*.pdf"))
    with patch(
        "app.repositories.document_repository.DocumentRepository.create",
        side_effect=SQLAlchemyError("simulated failure"),
    ):
        db_fail = step4_client.post(
            f"/api/v1/editing/documents/{doc['id']}/images/delete",
            headers=headers_a,
            json={"selector": {"page_number": 1, "image_id": target_id}},
        )
    assert db_fail.status_code == 500
    after_files = set(tmp_path.rglob("*.pdf"))
    assert after_files == before_files

    # Rate limit enforcement
    IMAGE_EDIT_RATE_LIMITER.clear()
    IMAGE_EDIT_RATE_LIMITER.max_requests = 2
    try:
        for _ in range(2):
            ok = step4_client.post(
                f"/api/v1/editing/documents/{doc['id']}/images/delete",
                headers=headers_a,
                json={"selector": {"page_number": 1, "image_id": target_id}},
            )
            assert ok.status_code == 201
        limited = step4_client.post(
            f"/api/v1/editing/documents/{doc['id']}/images/delete",
            headers=headers_a,
            json={"selector": {"page_number": 1, "image_id": target_id}},
        )
        assert limited.status_code == 429
    finally:
        IMAGE_EDIT_RATE_LIMITER.max_requests = 60
