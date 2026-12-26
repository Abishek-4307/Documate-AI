"""Backend tests for Advanced PDF Editor Step 1: font registry and rich-text insertion."""

from collections.abc import Generator
import hashlib
import io
import json
from pathlib import Path
import shutil
import struct
import unicodedata
import uuid

from fastapi.testclient import TestClient
import pymupdf
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from main import app
from app.services.font_registry_service import (
    DEFAULT_FONTS_ASSETS_DIR,
    FontNotFoundError,
    FontRegistryService,
    UnsupportedCharactersError,
    inspect_font_embedding_permission,
)
from app.services.pdf_rich_text_service import PdfRichTextService, RichTextStyle

TEST_SECRET_KEY = "unit-test-editor-step1-secret-key-minimum-32-chars"


def _make_blank_pdf_bytes(*, width: float = 595, height: float = 842, rotate: int = 0) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=width, height=height)
    if rotate:
        page.set_rotation(rotate)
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
def client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    token_revocation_store.clear()
    login_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pwd = "StrongFontPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Font Tester",
            "email": email,
            "password": pwd,
            "confirm_password": pwd,
        },
    )
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_pdf(client: TestClient, headers: dict[str, str], name: str, raw: bytes) -> dict:
    resp = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (name, raw, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()


def test_bundled_font_discovery_checksums_and_licenses() -> None:
    """All 4 bundled SIL OFL 1.1 families and 16 variants pass SHA-256 discovery."""
    registry = FontRegistryService(enable_host_fallbacks=False)
    families = registry.list_families()
    family_ids = {f.family_id for f in families}
    assert family_ids == {
        "liberation_sans",
        "liberation_serif",
        "liberation_mono",
        "noto_sans",
    }

    for fam in families:
        assert fam.license_spdx == "OFL-1.1"
        assert fam.license_path.is_file()
        assert fam.is_available
        for variant_name in ("regular", "bold", "italic", "bold_italic"):
            asset = fam.variants[variant_name]
            assert asset.available is True
            assert asset.checksum_valid is True
            assert asset.path.is_file()

    assert (DEFAULT_FONTS_ASSETS_DIR / "NOTICE.md").is_file()


def test_font_family_resolution_aliases_fallback_and_missing_fonts(tmp_path: Path) -> None:
    """Aliases, variant fallback, checksum mismatch, and missing manifest behave safely."""
    registry = FontRegistryService(enable_host_fallbacks=False)

    # Alias lookup
    resolved_arial = registry.resolve_variant("Arial", bold=True, italic=False)
    assert resolved_arial.family_id == "liberation_sans"
    assert resolved_arial.variant == "bold"

    resolved_times = registry.resolve_variant("Times New Roman", italic=True)
    assert resolved_times.family_id == "liberation_serif"
    assert resolved_times.variant == "italic"

    resolved_courier = registry.resolve_variant("Courier New")
    assert resolved_courier.family_id == "liberation_mono"
    assert resolved_courier.variant == "regular"

    # Unknown font fallback vs strict rejection
    unknown_fb = registry.resolve_variant("NonExistentFancyFont", allow_fallback=True)
    assert unknown_fb.family_id == "liberation_sans"
    assert unknown_fb.fallback_used is True
    assert "unavailable" in (unknown_fb.fallback_reason or "").lower()

    with pytest.raises(FontNotFoundError):
        registry.resolve_variant("NonExistentFancyFont", allow_fallback=False)

    # Empty/missing manifest directory fails cleanly
    empty_reg = FontRegistryService(assets_dir=tmp_path / "empty", enable_host_fallbacks=False)
    assert empty_reg.list_families() == []
    with pytest.raises(FontNotFoundError):
        empty_reg.resolve_variant("liberation_sans", allow_fallback=True)

    # Missing variant + tampered checksum detection in copied manifest
    copy_dir = tmp_path / "fonts_copy"
    shutil.copytree(DEFAULT_FONTS_ASSETS_DIR, copy_dir)
    (copy_dir / "liberation" / "LiberationSerif-BoldItalic.ttf").unlink()
    (copy_dir / "noto" / "NotoSans-Regular.ttf").write_bytes(b"corrupted-font-bytes")

    tampered_reg = FontRegistryService(
        assets_dir=copy_dir,
        verify_checksums=True,
        enable_host_fallbacks=False,
    )
    # Serif BoldItalic missing -> safely falls back to Serif Bold
    serif_bi = tampered_reg.resolve_variant(
        "liberation_serif", bold=True, italic=True, allow_fallback=True
    )
    assert serif_bi.family_id == "liberation_serif"
    assert serif_bi.variant == "bold"
    assert serif_bi.fallback_used is True

    # Corrupted NotoSans-Regular fails checksum and is rejected when strict
    with pytest.raises(FontNotFoundError):
        tampered_reg.resolve_variant(
            "noto_sans", bold=False, italic=False, allow_fallback=False
        )

    # Ensure manifest JSON includes 4 families cleanly
    manifest = json.loads((DEFAULT_FONTS_ASSETS_DIR / "manifest.json").read_text("utf-8"))
    assert len(manifest["families"]) == 4


def test_rich_text_formatting_bold_italic_underline_alignment_multiline_and_color() -> None:
    """Inserted text uses actual PDF text objects with exact font, color, underline, align, and spacing."""
    registry = FontRegistryService(enable_host_fallbacks=False)
    service = PdfRichTextService(font_registry=registry)

    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # 1. Bold + Italic + Underline point text in Liberation Serif, colored #dc2626
    res1 = service.insert_text_at_position(
        page,
        x=0.1,
        y=0.1,
        text="Serif Bold Italic Underlined",
        style=RichTextStyle(
            font_family="liberation_serif",
            font_size=18.0,
            color="#dc2626",
            bold=True,
            italic=True,
            underline=True,
        ),
    )
    assert res1.engine == "direct_ttf"
    assert res1.resolved_variant == "bold_italic"

    # 2. Multiline point text with custom line_spacing=2.0 in Liberation Mono
    res2 = service.insert_text_at_position(
        page,
        x=0.1,
        y=0.25,
        text="Mono Line 1\nMono Line 2",
        style=RichTextStyle(
            font_family="liberation_mono",
            font_size=12.0,
            color="#0f172a",
            line_spacing=2.0,
        ),
    )
    assert res2.line_count == 2

    # 3. Right-aligned wrapped textbox with Noto Sans + Bold + Underline
    service.insert_textbox(
        page,
        x=0.2,
        y=0.45,
        width=0.6,
        height=0.2,
        text="First wrapped line inside box\nSecond line",
        style=RichTextStyle(
            font_family="noto_sans",
            font_size=14.0,
            color="#1d4ed8",
            bold=True,
            underline=True,
            align="right",
            line_spacing=1.4,
            opacity=0.75,
        ),
    )

    # 4. Justified wrapped paragraph box
    service.insert_textbox(
        page,
        x=0.1,
        y=0.7,
        width=0.4,
        height=0.15,
        text="Word one two three four five six seven eight nine ten eleven twelve.",
        style=RichTextStyle(
            font_family="liberation_sans",
            font_size=11.0,
            align="justify",
        ),
    )

    pdf_bytes = doc.tobytes()
    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as out_doc:
        out_page = out_doc[0]
        # Verify real PDF text (not rasterized images)
        assert len(out_page.get_images()) == 0
        extracted = out_page.get_text()
        assert "Serif Bold Italic Underlined" in extracted
        assert "Mono Line 1" in extracted
        assert "Mono Line 2" in extracted
        assert "First wrapped line inside box" in extracted

        # Verify embedded TTF fonts
        font_names = " ".join(f[3] for f in out_page.get_fonts())
        assert "Liberation Serif Bold Italic" in font_names
        assert "Liberation Mono Regular" in font_names
        assert "Noto Sans Bold" in font_names
        assert "Liberation Sans Regular" in font_names

        # Verify underline vector drawings emitted
        assert len(out_page.get_drawings()) >= 2

        # Verify exact span formatting, color, and multiline Y spacing (12 * 2.0 = 24 pt)
        spans = [
            s
            for block in out_page.get_text("dict")["blocks"]
            for line in block.get("lines", [])
            for s in line.get("spans", [])
        ]
        serif_spans = [s for s in spans if "Serif Bold Italic" in s["text"]]
        assert len(serif_spans) == 1
        assert serif_spans[0]["color"] == 0xDC2626
        assert serif_spans[0]["size"] == pytest.approx(18.0, abs=0.1)
        assert serif_spans[0]["flags"] & 16  # bold
        assert serif_spans[0]["flags"] & 2   # italic

        mono_1 = next(s for s in spans if s["text"] == "Mono Line 1")
        mono_2 = next(s for s in spans if s["text"] == "Mono Line 2")
        assert (mono_2["origin"][1] - mono_1["origin"][1]) == pytest.approx(24.0, abs=0.5)

        right_span = next(s for s in spans if "Second line" in s["text"])
        # Box ends at 0.8 * 595 = 476 pt; right-aligned span ends near 476 pt
        assert right_span["bbox"][2] == pytest.approx(476.0, abs=2.0)


def test_unicode_english_cyrillic_and_missing_glyph_rejection() -> None:
    """English and Cyrillic work natively across bundled fonts; missing glyphs raise cleanly."""
    no_host_reg = FontRegistryService(enable_host_fallbacks=False)
    service = PdfRichTextService(font_registry=no_host_reg)

    doc = pymupdf.open()
    page = doc.new_page(width=595, height=400)

    service.insert_text_at_position(
        page,
        x=0.1,
        y=0.15,
        text="English and Русский Кириллица",
        style=RichTextStyle(font_family="noto_sans", font_size=14.0),
    )
    out = pymupdf.open(stream=doc.tobytes(), filetype="pdf")
    assert "English and Русский Кириллица" in out[0].get_text()

    # Without host fallbacks, characters outside bundled LGC fonts must NOT be silently corrupted
    with pytest.raises(UnsupportedCharactersError):
        service.insert_text_at_position(
            page,
            x=0.1,
            y=0.35,
            text="\U000E0001\U000E0002",
            style=RichTextStyle(font_family="liberation_sans"),
            strict_glyphs=True,
        )

    # Without host fallbacks, Japanese/Arabic/Indic also fail closed rather than silent tofu
    with pytest.raises(UnsupportedCharactersError):
        service.insert_text_at_position(
            page,
            x=0.1,
            y=0.5,
            text="こんにちは",
            style=RichTextStyle(font_family="noto_sans"),
            strict_glyphs=True,
        )


def test_multilingual_host_fallback_and_rtl_when_supported() -> None:
    """When host script fallbacks exist on this OS, RTL Arabic, Tamil, Japanese, and Simplified Chinese insert as real PDF text."""
    registry = FontRegistryService(enable_host_fallbacks=True)
    host_scripts = registry.discover_host_fallbacks()
    service = PdfRichTextService(font_registry=registry)

    samples = [
        ("arabic", "مرحبا بالعالم", "rtl"),
        ("tamil", "வணக்கம் உலகம்", "ltr"),
        ("japanese", "こんにちは世界", "ltr"),
        ("han_cjk", "你好世界", "ltr"),
        ("devanagari", "नमस्ते दुनिया", "ltr"),
    ]

    for script_key, sample_text, expected_dir in samples:
        if script_key not in host_scripts:
            continue
        doc = pymupdf.open()
        page = doc.new_page(width=595, height=400)
        res = service.insert_textbox(
            page,
            x=0.1,
            y=0.15,
            width=0.8,
            height=0.5,
            text=sample_text,
            style=RichTextStyle(font_family="noto_sans", font_size=14.0),
        )
        assert res.engine == "story_htmlbox"
        assert res.direction == expected_dir

        out_doc = pymupdf.open(stream=doc.tobytes(), filetype="pdf")
        out_text = out_doc[0].get_text()
        assert len(out_doc[0].get_images()) == 0
        assert len(out_text.strip()) > 0
        if script_key == "arabic":
            assert "مرحبا" in unicodedata.normalize("NFKC", out_text)
        elif script_key in {"tamil", "japanese", "han_cjk"}:
            assert sample_text in out_text


def test_editing_fonts_and_rich_text_apply_api_integration(
    client: TestClient,
) -> None:
    """GET /editing/fonts and POST /editing/apply enforce auth, persist rich PDF text, and keep original intact."""
    # Unauthenticated font list rejected
    assert client.get("/api/v1/editing/fonts").status_code == 401

    headers = _auth_headers(client, "rich_editor@example.com")
    fonts_resp = client.get("/api/v1/editing/fonts", headers=headers)
    assert fonts_resp.status_code == 200
    fjson = fonts_resp.json()
    assert fjson["default_family"] == "liberation_sans"
    assert [f["family_id"] for f in fjson["families"]] == [
        "liberation_sans",
        "liberation_serif",
        "liberation_mono",
        "noto_sans",
    ]
    # No host filesystem paths leaked
    serialized = json.dumps(fjson)
    assert "C:\\" not in serialized
    assert "/usr/" not in serialized

    src_bytes = _make_blank_pdf_bytes(width=600, height=400, rotate=90)
    src_sha = hashlib.sha256(src_bytes).hexdigest()
    doc = _upload_pdf(client, headers, "rotated_rich.pdf", src_bytes)

    apply_resp = client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": doc["id"],
            "output_filename": "rich_styled_output",
            "operations": [
                {
                    "type": "text",
                    "page_number": 1,
                    "x": 0.15,
                    "y": 0.2,
                    "text": "Heading Style\nSecond Line",
                    "font_family": "liberation_serif",
                    "font_size": 16,
                    "color": "#7c3aed",
                    "bold": True,
                    "italic": False,
                    "underline": True,
                    "align": "left",
                    "line_spacing": 1.5,
                    "opacity": 0.9,
                },
                {
                    "type": "textbox",
                    "page_number": 1,
                    "x": 0.15,
                    "y": 0.5,
                    "width": 0.6,
                    "height": 0.25,
                    "text": "Кириллица и English",
                    "font_family": "noto_sans",
                    "font_size": 13,
                    "color": "#0f172a",
                    "bold": False,
                    "italic": True,
                    "underline": False,
                    "fill_color": "#f8fafc",
                    "border_color": "#94a3b8",
                    "border_width": 1.0,
                    "line_spacing": 1.3,
                    "align": "center",
                    "opacity": 1.0,
                },
            ],
        },
    )
    assert apply_resp.status_code == 201
    out_id = apply_resp.json()["document_id"]

    dl = client.get(f"/api/v1/documents/{out_id}/download", headers=headers)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-")
    assert len(PdfReader(io.BytesIO(dl.content)).pages) == 1

    with pymupdf.open(stream=dl.content, filetype="pdf") as edited_pdf:
        p1_text = edited_pdf[0].get_text()
        assert "Heading Style" in p1_text
        assert "Second Line" in p1_text
        assert "Кириллица и English" in p1_text

    # Unsupported private-use glyph rejected safely (HTTP 422) rather than silent corruption
    bad_glyph_resp = client.post(
        "/api/v1/editing/apply",
        headers=headers,
        json={
            "document_id": doc["id"],
            "operations": [
                {
                    "type": "text",
                    "page_number": 1,
                    "x": 0.1,
                    "y": 0.1,
                    "text": "\U000E0001\U000E0002",
                    "font_family": "liberation_sans",
                }
            ],
        },
    )
    assert bad_glyph_resp.status_code == 422

    # Source PDF remained unchanged
    orig_dl = client.get(f"/api/v1/documents/{doc['id']}/download", headers=headers)
    assert hashlib.sha256(orig_dl.content).hexdigest() == src_sha


def _build_minimal_sfnt(*, fs_type: int | None, base_offset: int = 0) -> bytes:
    """Create a minimal binary SFNT container with or without an OS/2 table."""
    if fs_type is None:
        header = struct.pack(">4sHHHH", b"\x00\x01\x00\x00", 1, 16, 0, 0)
        head_entry = struct.pack(">4sIII", b"head", 0, base_offset + 28, 12)
        return header + head_entry + (b"\x00" * 12)

    header = struct.pack(">4sHHHH", b"\x00\x01\x00\x00", 1, 16, 0, 0)
    os2_entry = struct.pack(">4sIII", b"OS/2", 0, base_offset + 28, 16)
    os2_data = b"\x00" * 8 + struct.pack(">H", fs_type) + b"\x00" * 6
    return header + os2_entry + os2_data


def _patch_sfnt_fstype(ttf_bytes: bytes, new_fs_type: int) -> bytes:
    """Clone a real TTF and rewrite its OS/2 fsType field cleanly for permission testing."""
    buf = bytearray(ttf_bytes)
    num_tables = struct.unpack(">H", buf[4:6])[0]
    for idx in range(num_tables):
        entry_off = 12 + idx * 16
        t_tag, _, tbl_off, tbl_len = struct.unpack(">4sIII", buf[entry_off : entry_off + 16])
        if t_tag == b"OS/2" and tbl_len >= 10:
            struct.pack_into(">H", buf, tbl_off + 8, new_fs_type)
            return bytes(buf)
    raise AssertionError("Expected OS/2 table in test TTF")


def test_font_embedding_permissions_and_host_fallback_enforcement(tmp_path: Path) -> None:
    """OS/2 fsType restrictions (0x0002, 0x0200, missing OS/2, invalid container) are rejected."""
    # All bundled assets must permit embedding (installable 0x0000)
    for ttf_path in DEFAULT_FONTS_ASSETS_DIR.rglob("*.ttf"):
        perm = inspect_font_embedding_permission(ttf_path)
        assert perm.embedding_permitted is True
        assert perm.permission_level == "installable"

    # Synthetic permission flag tests
    for allowed_flag, expected_level in (
        (0x0000, "installable"),
        (0x0004, "preview_and_print"),
        (0x0008, "editable"),
    ):
        f_path = tmp_path / f"ok_{allowed_flag}.ttf"
        f_path.write_bytes(_build_minimal_sfnt(fs_type=allowed_flag))
        res = inspect_font_embedding_permission(f_path)
        assert res.embedding_permitted is True
        assert res.permission_level == expected_level

    for blocked_flag, expected_level in (
        (0x0002, "restricted_license"),
        (0x0200, "bitmap_only"),
        (0x0208, "bitmap_only"),
        (0x0003, "restricted_license"),
    ):
        f_path = tmp_path / f"blocked_{blocked_flag}.ttf"
        f_path.write_bytes(_build_minimal_sfnt(fs_type=blocked_flag))
        res = inspect_font_embedding_permission(f_path)
        assert res.embedding_permitted is False
        assert res.permission_level == expected_level

    no_os2 = tmp_path / "no_os2.ttf"
    no_os2.write_bytes(_build_minimal_sfnt(fs_type=None))
    assert inspect_font_embedding_permission(no_os2).embedding_permitted is False
    assert inspect_font_embedding_permission(no_os2).permission_level == "missing_os2"

    bad_hdr = tmp_path / "garbage.ttf"
    bad_hdr.write_bytes(b"NOT_A_FONT_HEADER_BYTES")
    assert inspect_font_embedding_permission(bad_hdr).embedding_permitted is False
    assert inspect_font_embedding_permission(bad_hdr).permission_level == "unknown_format"

    # TrueType Collection (.ttc) where 2nd face has Restricted License (0x0002) -> rejected
    face_ok = _build_minimal_sfnt(fs_type=0x0000, base_offset=20)
    face_bad_offset = 20 + len(face_ok)
    face_bad = _build_minimal_sfnt(fs_type=0x0002, base_offset=face_bad_offset)
    # ttcf header: tag(4), major(2), minor(2), numFonts(4), offset0(4), offset1(4) = 20 bytes
    ttc_bytes = (
        b"ttcf"
        + struct.pack(">HHI", 1, 0, 2)
        + struct.pack(">II", 20, face_bad_offset)
        + face_ok
        + face_bad
    )
    ttc_path = tmp_path / "mixed.ttc"
    ttc_path.write_bytes(ttc_bytes)
    ttc_perm = inspect_font_embedding_permission(ttc_path)
    assert ttc_perm.embedding_permitted is False
    assert ttc_perm.permission_level == "restricted_license"

    # Host fallback discovery skips restricted tahoma.ttf (0x0002) and rejects when no permitted font exists
    mock_host_dir = tmp_path / "host_fonts"
    mock_host_dir.mkdir()
    lib_ttf = (DEFAULT_FONTS_ASSETS_DIR / "liberation" / "LiberationSans-Regular.ttf").read_bytes()
    (mock_host_dir / "tahoma.ttf").write_bytes(_patch_sfnt_fstype(lib_ttf, 0x0002))

    reg_blocked = FontRegistryService(
        enable_host_fallbacks=True,
        host_font_dirs=(mock_host_dir,),
    )
    assert "arabic" not in reg_blocked.discover_host_fallbacks()

    rich_service = PdfRichTextService(font_registry=reg_blocked)
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=400)
    with pytest.raises(UnsupportedCharactersError):
        rich_service.insert_text_at_position(
            page,
            x=0.1,
            y=0.2,
            text="مرحبا",
            style=RichTextStyle(font_family="liberation_sans"),
            strict_glyphs=True,
        )

    # Also verify tampered/restricted bundled font with checksum disabled is STILL rejected by fsType check
    copy_dir = tmp_path / "bundled_restricted"
    shutil.copytree(DEFAULT_FONTS_ASSETS_DIR, copy_dir)
    for ttf in (copy_dir / "liberation").glob("LiberationSans-*.ttf"):
        ttf.write_bytes(_patch_sfnt_fstype(ttf.read_bytes(), 0x0002))
    reg_strict_perm = FontRegistryService(
        assets_dir=copy_dir,
        verify_checksums=False,
        enable_host_fallbacks=False,
    )
    with pytest.raises(FontNotFoundError):
        reg_strict_perm.resolve_variant("liberation_sans", allow_fallback=False)
