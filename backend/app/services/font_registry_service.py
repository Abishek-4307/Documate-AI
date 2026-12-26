"""Centralized font discovery, checksum verification, resolution, and script coverage service."""

from dataclasses import dataclass
from functools import lru_cache
import hashlib
import json
import logging
from pathlib import Path
import re
import struct
import unicodedata

import pymupdf

logger = logging.getLogger(__name__)

DEFAULT_FONTS_ASSETS_DIR = Path(__file__).resolve().parents[2] / "assets" / "fonts"
DEFAULT_FONT_FAMILY = "liberation_sans"

FONT_VARIANT_KEYS: tuple[str, ...] = ("regular", "bold", "italic", "bold_italic")

HOST_FONT_DIR_CANDIDATES: tuple[Path, ...] = (
    Path(r"C:\Windows\Fonts"),
    Path("/usr/share/fonts"),
    Path("/usr/local/share/fonts"),
    Path("/System/Library/Fonts"),
    Path("/Library/Fonts"),
    Path.home() / ".local" / "share" / "fonts",
)

HOST_SCRIPT_FONT_CANDIDATES: dict[str, tuple[str, ...]] = {
    "arabic": (
        "tahoma.ttf",
        "arial.ttf",
        "NotoSansArabic-Regular.ttf",
        "NotoNaskhArabic-Regular.ttf",
    ),
    "devanagari": (
        "Nirmala.ttc",
        "mangal.ttf",
        "NotoSansDevanagari-Regular.ttf",
        "Lohit-Devanagari.ttf",
    ),
    "tamil": (
        "Nirmala.ttc",
        "latha.ttf",
        "NotoSansTamil-Regular.ttf",
        "Lohit-Tamil.ttf",
    ),
    "japanese": (
        "YuGothR.ttc",
        "msgothic.ttc",
        "meiryo.ttc",
        "msyh.ttc",
        "NotoSansCJKjp-Regular.otf",
        "NotoSansJP-Regular.ttf",
    ),
    "han_cjk": (
        "msyh.ttc",
        "simsun.ttc",
        "YuGothR.ttc",
        "NotoSansCJKsc-Regular.otf",
        "NotoSansSC-Regular.ttf",
    ),
}

SCRIPT_FONT_STACK_FALLBACK_ORDER: tuple[str, ...] = (
    "arabic",
    "devanagari",
    "tamil",
    "japanese",
    "han_cjk",
)

SCRIPT_HUMAN_LABELS: dict[str, str] = {
    "latin": "Latin / English",
    "cyrillic": "Cyrillic",
    "greek": "Greek",
    "arabic": "Arabic",
    "devanagari": "Devanagari (Hindi)",
    "tamil": "Tamil",
    "japanese": "Japanese",
    "han_cjk": "Simplified Chinese / Han",
    "other": "Other Unicode",
}

WHITESPACE_CONTROL_CATEGORIES = {"Zs", "Zl", "Zp", "Cc", "Cf"}


class FontRegistryError(Exception):
    """Base error raised for missing or invalid font configuration."""


class FontNotFoundError(FontRegistryError):
    """Raised when a requested font family or usable font asset cannot be resolved."""


class UnsupportedCharactersError(FontRegistryError):
    """Raised when text contains characters unsupported by available fonts."""


@dataclass(frozen=True)
class FontEmbeddingPermission:
    """OpenType/TrueType OS/2 fsType embedding permission inspection result."""

    fs_type: int | None
    embedding_permitted: bool
    bitmap_only: bool
    no_subsetting: bool
    permission_level: str
    reason: str | None = None


def inspect_font_embedding_permission(font_path: Path) -> FontEmbeddingPermission:
    """Inspect OpenType/TrueType OS/2 fsType flags for all faces in a font or TTC file.

    Fails closed (embedding_permitted=False) if the file cannot be read, lacks a valid
    SFNT/TTC header or OS/2 table, sets Restricted License embedding (0x0002), or sets
    Bitmap-only embedding (0x0200).
    """
    try:
        data = font_path.read_bytes()
    except OSError as exc:
        return FontEmbeddingPermission(
            fs_type=None,
            embedding_permitted=False,
            bitmap_only=False,
            no_subsetting=False,
            permission_level="unreadable",
            reason=f"Unable to read font file ({type(exc).__name__}).",
        )

    if len(data) < 12:
        return FontEmbeddingPermission(
            fs_type=None,
            embedding_permitted=False,
            bitmap_only=False,
            no_subsetting=False,
            permission_level="invalid",
            reason="Font file is truncated or invalid.",
        )

    header_tag = data[:4]
    valid_sfnt_versions = {b"\x00\x01\x00\x00", b"OTTO", b"true", b"typ1"}
    face_offsets: tuple[int, ...]

    if header_tag == b"ttcf":
        num_fonts = struct.unpack(">I", data[8:12])[0]
        if num_fonts <= 0 or num_fonts > 64 or len(data) < 12 + 4 * num_fonts:
            return FontEmbeddingPermission(
                fs_type=None,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=False,
                permission_level="invalid",
                reason="Invalid TrueType Collection header; embedding permissions unknown.",
            )
        face_offsets = struct.unpack(f">{num_fonts}I", data[12 : 12 + 4 * num_fonts])
    elif header_tag in valid_sfnt_versions:
        face_offsets = (0,)
    else:
        return FontEmbeddingPermission(
            fs_type=None,
            embedding_permitted=False,
            bitmap_only=False,
            no_subsetting=False,
            permission_level="unknown_format",
            reason="Unsupported font container format; embedding permissions cannot be established.",
        )

    observed_fs_types: list[int] = []
    any_no_subsetting = False

    for face_off in face_offsets:
        if face_off < 0 or face_off + 12 > len(data):
            return FontEmbeddingPermission(
                fs_type=None,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=False,
                permission_level="invalid",
                reason="Invalid SFNT face offset; embedding permissions cannot be established.",
            )
        sfnt_ver, num_tables = struct.unpack(">4sH", data[face_off : face_off + 6])
        if sfnt_ver not in valid_sfnt_versions or num_tables <= 0:
            return FontEmbeddingPermission(
                fs_type=None,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=False,
                permission_level="invalid",
                reason="Corrupted SFNT table directory.",
            )
        dir_end = face_off + 12 + num_tables * 16
        if dir_end > len(data):
            return FontEmbeddingPermission(
                fs_type=None,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=False,
                permission_level="invalid",
                reason="Truncated SFNT table directory.",
            )

        face_fs_type: int | None = None
        for idx in range(num_tables):
            entry_off = face_off + 12 + idx * 16
            t_tag, _, tbl_off, tbl_len = struct.unpack(">4sIII", data[entry_off : entry_off + 16])
            if t_tag == b"OS/2":
                if tbl_len < 10 or tbl_off + 10 > len(data):
                    return FontEmbeddingPermission(
                        fs_type=None,
                        embedding_permitted=False,
                        bitmap_only=False,
                        no_subsetting=False,
                        permission_level="invalid",
                        reason="Corrupted OS/2 table; embedding permissions cannot be established.",
                    )
                face_fs_type = struct.unpack(">H", data[tbl_off + 8 : tbl_off + 10])[0]
                break

        if face_fs_type is None:
            return FontEmbeddingPermission(
                fs_type=None,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=False,
                permission_level="missing_os2",
                reason="Font lacks an OS/2 table; embedding permissions cannot be established.",
            )

        observed_fs_types.append(face_fs_type)
        if face_fs_type & 0x0200:
            return FontEmbeddingPermission(
                fs_type=face_fs_type,
                embedding_permitted=False,
                bitmap_only=True,
                no_subsetting=bool(face_fs_type & 0x0100),
                permission_level="bitmap_only",
                reason="Font sets OS/2 fsType bitmap-only embedding (0x0200); outline embedding prohibited.",
            )

        lower_perm = face_fs_type & 0x000F
        if lower_perm == 0x0002 or (face_fs_type & 0x0002):
            return FontEmbeddingPermission(
                fs_type=face_fs_type,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=bool(face_fs_type & 0x0100),
                permission_level="restricted_license",
                reason="Font sets OS/2 fsType Restricted License embedding (0x0002); embedding prohibited.",
            )

        if lower_perm not in (0x0000, 0x0004, 0x0008):
            return FontEmbeddingPermission(
                fs_type=face_fs_type,
                embedding_permitted=False,
                bitmap_only=False,
                no_subsetting=bool(face_fs_type & 0x0100),
                permission_level="unrecognized",
                reason="Unrecognized OS/2 fsType permission bits; embedding denied safely.",
            )

        if face_fs_type & 0x0100:
            any_no_subsetting = True

    first_fs = observed_fs_types[0] if observed_fs_types else None
    perm_bits = (first_fs & 0x000F) if first_fs is not None else 0
    level_map = {
        0x0000: "installable",
        0x0004: "preview_and_print",
        0x0008: "editable",
    }
    return FontEmbeddingPermission(
        fs_type=first_fs,
        embedding_permitted=True,
        bitmap_only=False,
        no_subsetting=any_no_subsetting,
        permission_level=level_map.get(perm_bits, "installable"),
        reason=None,
    )


@dataclass(frozen=True)
class BundledVariantAsset:
    variant: str
    path: Path
    sha256: str
    available: bool
    checksum_valid: bool
    embedding_permitted: bool = False
    permission_level: str = "unverified"
    error: str | None = None


@dataclass(frozen=True)
class BundledFontFamily:
    family_id: str
    display_name: str
    category: str
    version: str
    license_spdx: str
    license_path: Path
    source_url: str
    aliases: tuple[str, ...]
    variants: dict[str, BundledVariantAsset]

    @property
    def is_available(self) -> bool:
        return any(
            v.available and v.checksum_valid and v.embedding_permitted
            for v in self.variants.values()
        )


@dataclass(frozen=True)
class ResolvedFontVariant:
    family_id: str
    display_name: str
    requested_family: str
    variant: str
    path: Path
    is_bold: bool
    is_italic: bool
    fallback_used: bool
    fallback_reason: str | None = None
    embedding_permitted: bool = True
    permission_level: str = "installable"


@dataclass(frozen=True)
class HostFallbackFont:
    script: str
    filename: str
    path: Path
    fs_type: int | None = None
    permission_level: str = "unknown"


@dataclass(frozen=True)
class TextScriptCoverage:
    requested_family: str
    resolved_family: str
    detected_scripts: tuple[str, ...]
    direction: str  # "ltr" | "rtl" | "mixed"
    total_checked_chars: int
    supported_in_primary_count: int
    all_chars_supported: bool
    requires_fallback: bool
    requires_complex_shaping: bool
    fallback_families_used: tuple[str, ...]
    host_fallbacks_used: tuple[HostFallbackFont, ...]
    unsupported_chars: tuple[str, ...]


def _normalize_family_token(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")
    return cleaned


def _compute_sha256(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest().lower()


@lru_cache(maxsize=64)
def _load_pymupdf_font(font_path_str: str) -> pymupdf.Font:
    return pymupdf.Font(fontfile=font_path_str)


def _classify_char_script(ch: str) -> str:
    cp = ord(ch)
    if (0x0041 <= cp <= 0x024F) or (0x1E00 <= cp <= 0x1EFF):
        return "latin"
    if (0x0400 <= cp <= 0x052F) or (0x2DE0 <= cp <= 0x2DFF) or (0xA640 <= cp <= 0xA69F):
        return "cyrillic"
    if 0x0370 <= cp <= 0x03FF:
        return "greek"
    if (
        (0x0600 <= cp <= 0x06FF)
        or (0x0750 <= cp <= 0x077F)
        or (0x08A0 <= cp <= 0x08FF)
        or (0xFB50 <= cp <= 0xFDFF)
        or (0xFE70 <= cp <= 0xFEFF)
    ):
        return "arabic"
    if (0x0900 <= cp <= 0x097F) or (0xA8E0 <= cp <= 0xA8FF):
        return "devanagari"
    if 0x0B80 <= cp <= 0x0BFF:
        return "tamil"
    if (0x3040 <= cp <= 0x309F) or (0x30A0 <= cp <= 0x30FF) or (0x31F0 <= cp <= 0x31FF):
        return "japanese"
    if (0x4E00 <= cp <= 0x9FFF) or (0x3400 <= cp <= 0x4DBF) or (0x3000 <= cp <= 0x303F):
        return "han_cjk"
    return "other"


def detect_text_direction(text: str) -> str:
    """Detect BiDi directionality ('ltr', 'rtl', or 'mixed') safely from Unicode text."""
    rtl_count = 0
    ltr_count = 0
    for ch in text:
        bidi = unicodedata.bidirectional(ch)
        if bidi in {"R", "AL", "RLE", "RLO", "RLI"}:
            rtl_count += 1
        elif bidi in {"L", "LRE", "LRO", "LRI"}:
            ltr_count += 1

    if rtl_count > 0 and ltr_count == 0:
        return "rtl"
    if rtl_count > 0 and ltr_count > 0:
        return "mixed"
    return "ltr"


def _preferred_variant_order(bold: bool, italic: bool) -> tuple[str, ...]:
    if bold and italic:
        return ("bold_italic", "bold", "italic", "regular")
    if bold:
        return ("bold", "bold_italic", "regular", "italic")
    if italic:
        return ("italic", "bold_italic", "regular", "bold")
    return ("regular", "bold", "italic", "bold_italic")


class FontRegistryService:
    """Centralized, verified registry for bundled PDF fonts and optional host script fallbacks."""

    def __init__(
        self,
        *,
        assets_dir: Path | None = None,
        verify_checksums: bool = True,
        enable_host_fallbacks: bool = True,
        host_font_dirs: tuple[Path, ...] | None = None,
    ) -> None:
        self.assets_dir = (assets_dir or DEFAULT_FONTS_ASSETS_DIR).resolve()
        self.verify_checksums = verify_checksums
        self.enable_host_fallbacks = enable_host_fallbacks
        self.host_font_dirs = (
            host_font_dirs if host_font_dirs is not None else HOST_FONT_DIR_CANDIDATES
        )

        self._families: dict[str, BundledFontFamily] = {}
        self._alias_map: dict[str, str] = {}
        self._manifest_error: str | None = None
        self._host_fallbacks: dict[str, HostFallbackFont] | None = None

        self._load_manifest()

    def _safe_asset_path(self, relative_path: str) -> Path | None:
        if not relative_path or Path(relative_path).is_absolute():
            return None
        candidate = (self.assets_dir / relative_path).resolve()
        try:
            candidate.relative_to(self.assets_dir)
        except ValueError:
            return None
        return candidate

    def _load_manifest(self) -> None:
        manifest_path = self.assets_dir / "manifest.json"
        if not manifest_path.is_file():
            self._manifest_error = "Font manifest file is missing."
            return

        try:
            raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            self._manifest_error = f"Unable to read font manifest: {type(exc).__name__}"
            return

        for fam in raw.get("families", []):
            family_id = _normalize_family_token(fam.get("family_id"))
            if not family_id:
                continue

            license_rel = str(fam.get("license_file") or "")
            license_path = self._safe_asset_path(license_rel) or (self.assets_dir / "NOTICE.md")

            variants: dict[str, BundledVariantAsset] = {}
            for variant_key, vdata in (fam.get("variants") or {}).items():
                rel_path = str(vdata.get("path") or "")
                expected_sha = str(vdata.get("sha256") or "").strip().lower()
                resolved_path = self._safe_asset_path(rel_path)

                if resolved_path is None or not resolved_path.is_file():
                    variants[variant_key] = BundledVariantAsset(
                        variant=variant_key,
                        path=resolved_path or (self.assets_dir / rel_path),
                        sha256=expected_sha,
                        available=False,
                        checksum_valid=False,
                        error="Font file missing from bundle.",
                    )
                    continue

                checksum_ok = True
                err_msg = None
                if self.verify_checksums and expected_sha:
                    actual_sha = _compute_sha256(resolved_path)
                    if actual_sha != expected_sha:
                        checksum_ok = False
                        err_msg = "Font file checksum mismatch."

                perm = inspect_font_embedding_permission(resolved_path)
                if checksum_ok and not perm.embedding_permitted:
                    err_msg = perm.reason

                variants[variant_key] = BundledVariantAsset(
                    variant=variant_key,
                    path=resolved_path,
                    sha256=expected_sha,
                    available=True,
                    checksum_valid=checksum_ok,
                    embedding_permitted=perm.embedding_permitted,
                    permission_level=perm.permission_level,
                    error=err_msg,
                )

            aliases = tuple(
                dict.fromkeys(
                    [_normalize_family_token(a) for a in (fam.get("aliases") or []) if a]
                    + [family_id, _normalize_family_token(fam.get("display_name"))]
                )
            )
            entry = BundledFontFamily(
                family_id=family_id,
                display_name=str(fam.get("display_name") or family_id),
                category=str(fam.get("category") or "sans-serif"),
                version=str(fam.get("version") or ""),
                license_spdx=str(fam.get("license_spdx") or "OFL-1.1"),
                license_path=license_path,
                source_url=str(fam.get("source_url") or ""),
                aliases=aliases,
                variants=variants,
            )
            self._families[family_id] = entry
            for alias in aliases:
                if alias and alias not in self._alias_map:
                    self._alias_map[alias] = family_id

    def discover_host_fallbacks(self) -> dict[str, HostFallbackFont]:
        """Scan standard OS font directories for non-Latin script fallback fonts without downloading."""
        if not self.enable_host_fallbacks:
            return {}
        if self._host_fallbacks is not None:
            return self._host_fallbacks

        file_index: dict[str, tuple[str, Path]] = {}
        for directory in self.host_font_dirs:
            if not directory.is_dir():
                continue
            try:
                for item in directory.rglob("*"):
                    if item.is_file() and item.suffix.lower() in {".ttf", ".ttc", ".otf"}:
                        lowered = item.name.lower()
                        if lowered not in file_index:
                            file_index[lowered] = (item.name, item)
            except OSError:
                continue

        discovered: dict[str, HostFallbackFont] = {}
        rejected_notes: list[str] = []
        perm_cache: dict[Path, FontEmbeddingPermission] = {}

        for script_key, candidates in HOST_SCRIPT_FONT_CANDIDATES.items():
            for cand in candidates:
                hit = file_index.get(cand.lower())
                if hit is None:
                    continue
                actual_name, full_path = hit
                perm = perm_cache.get(full_path)
                if perm is None:
                    perm = inspect_font_embedding_permission(full_path)
                    perm_cache[full_path] = perm
                if not perm.embedding_permitted:
                    rejected_notes.append(f"{actual_name}:{perm.permission_level}")
                    continue
                discovered[script_key] = HostFallbackFont(
                    script=script_key,
                    filename=actual_name,
                    path=full_path,
                    fs_type=perm.fs_type,
                    permission_level=perm.permission_level,
                )
                break

        if rejected_notes:
            logger.info(
                "Skipped host font candidate(s) failing OS/2 fsType embedding check: %s",
                ", ".join(sorted(set(rejected_notes))[:10]),
            )

        self._host_fallbacks = discovered
        return discovered

    def list_families(self, *, include_unavailable: bool = False) -> list[BundledFontFamily]:
        items = list(self._families.values())
        if include_unavailable:
            return items
        return [fam for fam in items if fam.is_available]

    def get_bundled_archive_files(self) -> list[tuple[Path, str]]:
        """Return verified, embedding-permitted bundled font `(path, filename)` entries."""
        entries: list[tuple[Path, str]] = []
        seen_names: set[str] = set()
        for fam in self._families.values():
            for v in fam.variants.values():
                if (
                    v.available
                    and v.checksum_valid
                    and v.embedding_permitted
                    and v.path.name not in seen_names
                ):
                    seen_names.add(v.path.name)
                    entries.append((v.path, v.path.name))
        return entries

    def get_bundled_archive_dirs(self) -> list[Path]:
        dirs: list[Path] = []
        for fam in self._families.values():
            for v in fam.variants.values():
                if (
                    v.available
                    and v.checksum_valid
                    and v.embedding_permitted
                    and v.path.parent not in dirs
                ):
                    dirs.append(v.path.parent)
        return dirs

    def resolve_font_family(
        self,
        font_family: str | None,
        *,
        allow_fallback: bool = True,
    ) -> tuple[BundledFontFamily, bool, str | None]:
        """Resolve a family ID or alias to a verified available BundledFontFamily."""
        normalized = _normalize_family_token(font_family) or DEFAULT_FONT_FAMILY
        matched_id = self._alias_map.get(normalized)

        if matched_id and matched_id in self._families:
            fam = self._families[matched_id]
            if fam.is_available:
                fallback_used = matched_id != normalized and normalized not in fam.aliases
                return fam, fallback_used, None

        if not allow_fallback:
            reason = self._manifest_error or f"Font family '{font_family or normalized}' is unavailable."
            raise FontNotFoundError(reason)

        fallback_order = [DEFAULT_FONT_FAMILY, "noto_sans", "liberation_serif", "liberation_mono"]
        for cand_id in fallback_order:
            cand = self._families.get(cand_id)
            if cand and cand.is_available:
                reason = (
                    f"Requested font '{font_family}' unavailable; using '{cand.display_name}' fallback."
                )
                return cand, True, reason

        for cand in self._families.values():
            if cand.is_available:
                reason = (
                    f"Requested font '{font_family}' unavailable; using '{cand.display_name}' fallback."
                )
                return cand, True, reason

        raise FontNotFoundError(
            self._manifest_error or "No valid bundled font assets are available."
        )

    def resolve_variant(
        self,
        font_family: str | None = None,
        *,
        bold: bool = False,
        italic: bool = False,
        allow_fallback: bool = True,
    ) -> ResolvedFontVariant:
        """Resolve a concrete verified TTF variant for the requested family and weight/style."""
        requested_label = (font_family or DEFAULT_FONT_FAMILY).strip() or DEFAULT_FONT_FAMILY
        fam, fam_fallback, fam_reason = self.resolve_font_family(
            font_family, allow_fallback=allow_fallback
        )

        order = _preferred_variant_order(bold=bold, italic=italic)
        desired_variant = order[0]

        for idx, v_key in enumerate(order):
            asset = fam.variants.get(v_key)
            if (
                asset
                and asset.available
                and asset.checksum_valid
                and asset.embedding_permitted
            ):
                variant_fallback = idx > 0
                reason = fam_reason
                if variant_fallback and allow_fallback:
                    extra = f"Variant '{desired_variant}' missing; substituted '{v_key}'."
                    reason = f"{reason} {extra}".strip() if reason else extra
                elif variant_fallback and not allow_fallback:
                    raise FontNotFoundError(
                        f"Requested variant '{desired_variant}' missing for '{fam.display_name}'."
                    )

                return ResolvedFontVariant(
                    family_id=fam.family_id,
                    display_name=fam.display_name,
                    requested_family=requested_label,
                    variant=v_key,
                    path=asset.path,
                    is_bold="bold" in v_key,
                    is_italic="italic" in v_key,
                    fallback_used=fam_fallback or variant_fallback,
                    fallback_reason=reason,
                    embedding_permitted=asset.embedding_permitted,
                    permission_level=asset.permission_level,
                )

        raise FontNotFoundError(
            f"No usable font files available for family '{fam.display_name}'."
        )

    def _font_has_glyph(self, font_path: Path, ch: str) -> bool:
        try:
            font_obj = _load_pymupdf_font(str(font_path))
            return bool(font_obj.has_glyph(ord(ch)))
        except Exception:
            return False

    def inspect_text_coverage(
        self,
        text: str,
        *,
        font_family: str | None = None,
        bold: bool = False,
        italic: bool = False,
        allow_fallback: bool = True,
        allow_host_fallbacks: bool = True,
    ) -> TextScriptCoverage:
        """Inspect actual Unicode glyph coverage and script directionality before PDF insertion."""
        primary = self.resolve_variant(
            font_family, bold=bold, italic=italic, allow_fallback=allow_fallback
        )
        normalized_text = unicodedata.normalize("NFC", text or "")
        direction = detect_text_direction(normalized_text)

        seen_scripts: list[str] = []
        fallback_families: list[str] = []
        host_fallbacks_used: list[HostFallbackFont] = []
        unsupported: list[str] = []

        total_checked = 0
        supported_primary = 0

        bundled_fallback_variants: list[ResolvedFontVariant] = []
        for sib_id in ("noto_sans", "liberation_sans", "liberation_serif", "liberation_mono"):
            if sib_id == primary.family_id:
                continue
            fam = self._families.get(sib_id)
            if fam and fam.is_available:
                try:
                    bundled_fallback_variants.append(
                        self.resolve_variant(sib_id, bold=bold, italic=italic, allow_fallback=True)
                    )
                except FontRegistryError:
                    continue

        host_fallbacks = self.discover_host_fallbacks() if allow_host_fallbacks else {}

        for ch in normalized_text:
            cat = unicodedata.category(ch)
            if cat in WHITESPACE_CONTROL_CATEGORIES:
                continue
            total_checked += 1
            script = _classify_char_script(ch)
            if script not in seen_scripts and script != "other":
                seen_scripts.append(script)

            if self._font_has_glyph(primary.path, ch):
                supported_primary += 1
                continue

            if not allow_fallback:
                if ch not in unsupported:
                    unsupported.append(ch)
                continue

            covered = False
            for alt in bundled_fallback_variants:
                if self._font_has_glyph(alt.path, ch):
                    if alt.family_id not in fallback_families:
                        fallback_families.append(alt.family_id)
                    covered = True
                    break

            if not covered and host_fallbacks:
                # Check detected script candidate first, then Japanese/CJK overlap
                candidate_keys = [script]
                if script == "han_cjk":
                    candidate_keys.extend(["japanese", "han_cjk"])
                elif script == "japanese":
                    candidate_keys.extend(["han_cjk"])
                for key in SCRIPT_FONT_STACK_FALLBACK_ORDER:
                    if key not in candidate_keys:
                        candidate_keys.append(key)

                for key in dict.fromkeys(candidate_keys):
                    hf = host_fallbacks.get(key)
                    if hf and self._font_has_glyph(hf.path, ch):
                        if hf not in host_fallbacks_used:
                            host_fallbacks_used.append(hf)
                        covered = True
                        break

            if not covered and ch not in unsupported:
                unsupported.append(ch)

        complex_scripts = {"arabic", "devanagari", "tamil"}
        requires_complex = (
            direction in {"rtl", "mixed"}
            or bool(set(seen_scripts) & complex_scripts)
            or bool(host_fallbacks_used)
            or bool(fallback_families)
        )

        return TextScriptCoverage(
            requested_family=(font_family or primary.family_id),
            resolved_family=primary.family_id,
            detected_scripts=tuple(seen_scripts or ["latin"]),
            direction=direction,
            total_checked_chars=total_checked,
            supported_in_primary_count=supported_primary,
            all_chars_supported=(len(unsupported) == 0),
            requires_fallback=bool(fallback_families or host_fallbacks_used or primary.fallback_used),
            requires_complex_shaping=requires_complex,
            fallback_families_used=tuple(fallback_families),
            host_fallbacks_used=tuple(host_fallbacks_used),
            unsupported_chars=tuple(unsupported[:25]),
        )

    def get_capabilities_payload(self) -> dict:
        """Build JSON-safe capability metadata for API exposure without revealing host file paths."""
        host_fallbacks = self.discover_host_fallbacks()
        families_payload = []
        for fam in self._families.values():
            available_variants = [
                key
                for key, v in fam.variants.items()
                if v.available and v.checksum_valid and v.embedding_permitted
            ]
            families_payload.append(
                {
                    "family_id": fam.family_id,
                    "display_name": fam.display_name,
                    "category": fam.category,
                    "version": fam.version,
                    "license_spdx": fam.license_spdx,
                    "available": fam.is_available,
                    "variants": available_variants,
                    "native_scripts": ["latin", "cyrillic", "greek"],
                }
            )

        return {
            "default_family": DEFAULT_FONT_FAMILY,
            "families": families_payload,
            "host_fallback_scripts": sorted(host_fallbacks.keys()),
            "rtl_supported": ("arabic" in host_fallbacks),
        }


_default_registry: FontRegistryService | None = None


def get_font_registry() -> FontRegistryService:
    """Return shared process-level FontRegistryService instance."""
    global _default_registry
    if _default_registry is None:
        _default_registry = FontRegistryService()
    return _default_registry
