"""Structured PDF image extraction, placement identity, and lossless preview service (Step 4)."""

from collections import Counter
from dataclasses import dataclass
import hashlib
import io
import logging
import math
import uuid

from fastapi import HTTPException, status
from PIL import Image
import pymupdf
from sqlalchemy.orm import Session

from app.models.user import User
from app.services.pdf_editing_service import PdfEditingService
from app.services.pdf_text_extraction_service import normalize_box_dict
from app.services.storage_service import DocumentStorageBackend

logger = logging.getLogger(__name__)

_IMAGE_BLOCK_FLAGS = pymupdf.TEXT_PRESERVE_IMAGES | pymupdf.TEXT_MEDIABOX_CLIP
_CLIP_DIFF_TOLERANCE_PT = 1.5
_MAX_PREVIEW_DIM_PX = 1600


@dataclass(frozen=True)
class InternalImagePlacement:
    image_id: str
    page_number: int
    placement_index: int
    xref: int
    smask_xref: int
    occurrence_index: int
    occurrence_count: int
    in_form_xobject: bool
    is_clipped: bool
    has_transparency: bool
    pixel_width: int
    pixel_height: int
    bpc: int
    colorspace_name: str | None
    format_detected: str
    visible_bbox_pt: tuple[float, float, float, float]
    unclipped_bbox_pt: tuple[float, float, float, float]
    unrotated_visible_bbox_pt: tuple[float, float, float, float]
    unrotated_unclipped_bbox_pt: tuple[float, float, float, float]
    transform: tuple[float, float, float, float, float, float]
    rotation_deg: float
    scale_x: float
    scale_y: float
    aspect_ratio: float
    digest_hex: str


def _rect_iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    ix0 = max(ax0, bx0)
    iy0 = max(ay0, by0)
    ix1 = min(ax1, bx1)
    iy1 = min(ay1, by1)
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    area_a = max(0.0, ax1 - ax0) * max(0.0, ay1 - ay0)
    area_b = max(0.0, bx1 - bx0) * max(0.0, by1 - by0)
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def _rect_to_tuple(rect: pymupdf.Rect) -> tuple[float, float, float, float]:
    return (
        round(float(rect.x0), 4),
        round(float(rect.y0), 4),
        round(float(rect.x1), 4),
        round(float(rect.y1), 4),
    )


def _compute_visual_rotation_and_scale(
    transform: tuple[float, float, float, float, float, float],
    rot_matrix: pymupdf.Matrix,
    pixel_width: int,
    pixel_height: int,
    visible_bbox_pt: tuple[float, float, float, float],
) -> tuple[float, float, float]:
    """Compute clockwise visual rotation (degrees) and physical-to-points scale factors."""
    a, b, c, d, _, _ = transform
    vx = a * rot_matrix.a + b * rot_matrix.c
    vy = a * rot_matrix.b + b * rot_matrix.d
    ux = c * rot_matrix.a + d * rot_matrix.c
    uy = c * rot_matrix.b + d * rot_matrix.d

    if abs(vx) < 1e-9 and abs(vy) < 1e-9:
        rot_deg = 0.0
    else:
        rot_deg = math.degrees(math.atan2(vy, vx)) % 360.0
        if abs(rot_deg - 360.0) < 1e-4:
            rot_deg = 0.0

    # Rendered vector magnitudes in points
    basis_w = math.hypot(vx, vy)
    basis_h = math.hypot(ux, uy)
    if basis_w < 1e-3 or basis_h < 1e-3:
        vis_w = max(0.0, visible_bbox_pt[2] - visible_bbox_pt[0])
        vis_h = max(0.0, visible_bbox_pt[3] - visible_bbox_pt[1])
        basis_w = vis_w
        basis_h = vis_h

    scale_x = basis_w / max(pixel_width, 1)
    scale_y = basis_h / max(pixel_height, 1)
    return round(rot_deg, 2), round(scale_x, 4), round(scale_y, 4)


def _detect_clipped_visible_boxes(
    page: pymupdf.Page,
) -> list[tuple[float, float, float, float]]:
    """Extract clipped visible image bboxes (in unrotated page coords) via TEXT_MEDIABOX_CLIP."""
    try:
        tdict = page.get_text("dict", flags=_IMAGE_BLOCK_FLAGS)
    except Exception:
        return []
    boxes: list[tuple[float, float, float, float]] = []
    for block in tdict.get("blocks", []):
        if block.get("type") == 1 and block.get("bbox"):
            x0, y0, x1, y1 = [float(v) for v in block["bbox"]]
            if x1 > x0 and y1 > y0:
                boxes.append((x0, y0, x1, y1))
    return boxes


def _match_clipped_unrotated_bbox(
    unrot_unclipped: tuple[float, float, float, float],
    clipped_boxes: list[tuple[float, float, float, float]],
    used_indices: set[int],
) -> tuple[tuple[float, float, float, float], bool]:
    """Match an image placement's unclipped bbox to the tightest clipped block inside it."""
    ux0, uy0, ux1, uy1 = unrot_unclipped
    best_idx: int | None = None
    best_score = 0.0

    for idx, cbox in enumerate(clipped_boxes):
        if idx in used_indices:
            continue
        cx0, cy0, cx1, cy1 = cbox
        inter_w = min(ux1, cx1) - max(ux0, cx0)
        inter_h = min(uy1, cy1) - max(uy0, cy0)
        if inter_w <= 0.5 or inter_h <= 0.5:
            continue
        c_area = max((cx1 - cx0) * (cy1 - cy0), 1e-6)
        containment = (inter_w * inter_h) / c_area
        if containment < 0.85:
            continue
        iou = _rect_iou(unrot_unclipped, cbox)
        score = containment + iou
        if score > best_score:
            best_score = score
            best_idx = idx

    if best_idx is None:
        return unrot_unclipped, False

    used_indices.add(best_idx)
    matched = clipped_boxes[best_idx]
    clipped = (
        abs(matched[0] - ux0) > _CLIP_DIFF_TOLERANCE_PT
        or abs(matched[1] - uy0) > _CLIP_DIFF_TOLERANCE_PT
        or abs(matched[2] - ux1) > _CLIP_DIFF_TOLERANCE_PT
        or abs(matched[3] - uy1) > _CLIP_DIFF_TOLERANCE_PT
    )
    if not clipped:
        return unrot_unclipped, False
    # Clamp strictly within unclipped box
    cx0 = max(ux0, matched[0])
    cy0 = max(uy0, matched[1])
    cx1 = min(ux1, matched[2])
    cy1 = min(uy1, matched[3])
    if cx1 <= cx0 or cy1 <= cy0:
        return unrot_unclipped, False
    return (cx0, cy0, cx1, cy1), True


def extract_page_images_from_fitz(
    fitz_doc: pymupdf.Document,
    page_number: int,
) -> tuple[tuple[float, float, int], list[InternalImagePlacement]]:
    """Extract all image placements (including shared-resource & Form XObject ones) for one page."""
    page = fitz_doc[page_number - 1]
    page_rect = page.rect
    rot_matrix = page.rotation_matrix
    page_rotation = int(page.rotation or 0)

    # Map xref -> (smask_xref, in_form_xobject)
    xref_meta: dict[int, tuple[int, bool]] = {}
    for img_tuple in page.get_images(full=True):
        xref = int(img_tuple[0] or 0)
        smask = int(img_tuple[1] or 0)
        invoker = int(img_tuple[9] or 0) if len(img_tuple) > 9 else 0
        if xref > 0:
            prev_smask, prev_form = xref_meta.get(xref, (0, False))
            xref_meta[xref] = (
                max(prev_smask, smask),
                prev_form or (invoker > 0),
            )

    infos = page.get_image_info(xrefs=True)
    clipped_boxes = _detect_clipped_visible_boxes(page)
    used_clip_indices: set[int] = set()

    # Count occurrences per xref so shared resources can be reported explicitly
    xref_counts = Counter(int(info.get("xref") or 0) for info in infos)
    seen_per_xref: Counter[int] = Counter()

    # Cache base extracted format per xref to avoid repeated decode overhead
    format_cache: dict[int, str] = {}
    placements: list[InternalImagePlacement] = []

    for placement_index, info in enumerate(infos):
        raw_bbox = info.get("bbox")
        if not raw_bbox or len(raw_bbox) != 4:
            continue
        unrot_unclipped_rect = pymupdf.Rect(raw_bbox)
        if unrot_unclipped_rect.is_empty or unrot_unclipped_rect.width <= 0.1 or unrot_unclipped_rect.height <= 0.1:
            continue

        xref = int(info.get("xref") or 0)
        occ_idx = seen_per_xref[xref]
        seen_per_xref[xref] += 1
        occ_count = max(1, xref_counts.get(xref, 1))

        smask_xref, in_form_xobject = xref_meta.get(xref, (0, False))
        has_mask_flag = bool(info.get("has-mask"))
        has_transparency = has_mask_flag or smask_xref > 0

        if xref > 0 and xref not in format_cache:
            detected = "png"
            try:
                extracted = fitz_doc.extract_image(xref)
                if extracted and extracted.get("ext"):
                    detected = str(extracted["ext"]).lower()
            except Exception:
                detected = "png"
            format_cache[xref] = detected
        format_detected = format_cache.get(xref, "png")

        if format_detected == "png" and xref > 0:
            # Check raw extracted PNG alpha channel if not already flagged via SMask
            if not has_transparency:
                try:
                    ext_info = fitz_doc.extract_image(xref)
                    if ext_info and ext_info.get("image"):
                        with Image.open(io.BytesIO(ext_info["image"])) as im:
                            if im.mode in ("RGBA", "LA", "PA") or (
                                im.mode == "P" and "transparency" in im.info
                            ):
                                has_transparency = True
                except Exception:
                    pass

        unrot_unclipped_tuple = _rect_to_tuple(unrot_unclipped_rect)
        unrot_visible_tuple, is_clipped = _match_clipped_unrotated_bbox(
            unrot_unclipped_tuple, clipped_boxes, used_clip_indices
        )

        # Clip visually against page rect in visual coordinates
        vis_unclipped_rect = (unrot_unclipped_rect * rot_matrix) & page_rect
        vis_visible_rect = (pymupdf.Rect(unrot_visible_tuple) * rot_matrix) & page_rect
        if vis_visible_rect.is_empty or vis_visible_rect.width <= 0.1 or vis_visible_rect.height <= 0.1:
            continue
        if vis_unclipped_rect.is_empty:
            vis_unclipped_rect = vis_visible_rect

        visible_bbox_pt = _rect_to_tuple(vis_visible_rect)
        unclipped_bbox_pt = _rect_to_tuple(vis_unclipped_rect)

        pixel_width = max(1, int(info.get("width") or 1))
        pixel_height = max(1, int(info.get("height") or 1))
        bpc = max(1, int(info.get("bpc") or 8))
        cs_name = str(info.get("cs-name")) if info.get("cs-name") else None
        raw_transform = info.get("transform") or (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
        transform = tuple(round(float(v), 4) for v in raw_transform[:6])
        if len(transform) < 6:
            transform = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)

        rot_deg, scale_x, scale_y = _compute_visual_rotation_and_scale(
            transform,
            rot_matrix,
            pixel_width,
            pixel_height,
            visible_bbox_pt,
        )

        vis_w = max(visible_bbox_pt[2] - visible_bbox_pt[0], 1e-4)
        vis_h = max(visible_bbox_pt[3] - visible_bbox_pt[1], 1e-4)
        aspect_ratio = round(vis_w / vis_h, 4)

        digest_raw = info.get("digest") or b""
        digest_hex = digest_raw.hex()[:16] if isinstance(digest_raw, (bytes, bytearray)) else ""

        sig = (
            f"{page_number}|{placement_index}|{xref}|{occ_idx}|"
            f"{visible_bbox_pt[0]:.2f},{visible_bbox_pt[1]:.2f},{visible_bbox_pt[2]:.2f},{visible_bbox_pt[3]:.2f}|"
            f"{digest_hex}"
        )
        short_hash = hashlib.sha1(sig.encode("utf-8")).hexdigest()[:8]
        image_id = f"p{page_number}-img{placement_index}-x{xref}-{short_hash}"

        placements.append(
            InternalImagePlacement(
                image_id=image_id,
                page_number=page_number,
                placement_index=placement_index,
                xref=xref,
                smask_xref=smask_xref,
                occurrence_index=occ_idx,
                occurrence_count=occ_count,
                in_form_xobject=in_form_xobject,
                is_clipped=is_clipped,
                has_transparency=has_transparency,
                pixel_width=pixel_width,
                pixel_height=pixel_height,
                bpc=bpc,
                colorspace_name=cs_name,
                format_detected=format_detected,
                visible_bbox_pt=visible_bbox_pt,
                unclipped_bbox_pt=unclipped_bbox_pt,
                unrotated_visible_bbox_pt=unrot_visible_tuple,
                unrotated_unclipped_bbox_pt=unrot_unclipped_tuple,
                transform=transform,
                rotation_deg=rot_deg,
                scale_x=scale_x,
                scale_y=scale_y,
                aspect_ratio=aspect_ratio,
                digest_hex=digest_hex,
            )
        )

    return (float(page_rect.width), float(page_rect.height), page_rotation), placements


def serialize_image_placement(
    placement: InternalImagePlacement,
    page_rect: pymupdf.Rect,
) -> dict:
    """Serialize an InternalImagePlacement into API schema shape."""
    return {
        "image_id": placement.image_id,
        "page_number": placement.page_number,
        "xref": placement.xref,
        "smask_xref": placement.smask_xref,
        "occurrence_index": placement.occurrence_index,
        "occurrence_count": placement.occurrence_count,
        "is_shared_resource": placement.occurrence_count > 1,
        "in_form_xobject": placement.in_form_xobject,
        "is_clipped": placement.is_clipped,
        "has_transparency": placement.has_transparency,
        "pixel_width": placement.pixel_width,
        "pixel_height": placement.pixel_height,
        "bpc": placement.bpc,
        "colorspace_name": placement.colorspace_name,
        "format_detected": placement.format_detected,
        "bbox": normalize_box_dict(placement.visible_bbox_pt, page_rect),
        "bbox_pt": [round(float(v), 2) for v in placement.visible_bbox_pt],
        "unclipped_bbox": normalize_box_dict(placement.unclipped_bbox_pt, page_rect),
        "unclipped_bbox_pt": [round(float(v), 2) for v in placement.unclipped_bbox_pt],
        "transform": list(placement.transform),
        "rotation_deg": placement.rotation_deg,
        "scale_x": placement.scale_x,
        "scale_y": placement.scale_y,
        "aspect_ratio": placement.aspect_ratio,
    }


def extract_placement_image_bytes(
    fitz_doc: pymupdf.Document,
    placement: InternalImagePlacement,
) -> tuple[bytes, str, str]:
    """
    Extract lossless image bytes for an existing placement while preserving transparency
    and original JPEG stream where possible.
    Returns (image_bytes, extension, media_type).
    """
    if placement.xref <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected image does not expose an extractable PDF XObject stream.",
        )

    # Combine separate SMask alpha channel cleanly when present
    if placement.smask_xref > 0:
        base_pix = pymupdf.Pixmap(fitz_doc, placement.xref)
        if base_pix.colorspace and base_pix.colorspace.n > 3:
            base_pix = pymupdf.Pixmap(pymupdf.csRGB, base_pix)
        elif base_pix.colorspace is None:
            base_pix = pymupdf.Pixmap(pymupdf.csRGB, base_pix)
        mask_pix = pymupdf.Pixmap(fitz_doc, placement.smask_xref)
        if mask_pix.width == base_pix.width and mask_pix.height == base_pix.height:
            rgba_pix = pymupdf.Pixmap(base_pix, mask_pix)
            return rgba_pix.tobytes("png"), "png", "image/png"
        return base_pix.tobytes("png"), "png", "image/png"

    extracted = fitz_doc.extract_image(placement.xref)
    if not extracted or not extracted.get("image"):
        pix = pymupdf.Pixmap(fitz_doc, placement.xref)
        if pix.colorspace and pix.colorspace.n > 4:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        return pix.tobytes("png"), "png", "image/png"

    ext = str(extracted.get("ext") or "png").lower()
    raw = bytes(extracted["image"])
    if ext in ("jpg", "jpeg"):
        return raw, "jpg", "image/jpeg"
    if ext == "png":
        return raw, "png", "image/png"

    # Normalize other PDF image stream encodings (jp2, jbig2, tiff, etc.) to lossless PNG
    pix = pymupdf.Pixmap(fitz_doc, placement.xref)
    if pix.colorspace and pix.colorspace.n > 4:
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    return pix.tobytes("png"), "png", "image/png"


class PdfImageExtractionService:
    """Extracts structured image placements and image previews from user-owned PDFs."""

    def __init__(self, db: Session, storage: DocumentStorageBackend | None = None) -> None:
        self.db = db
        self.editing_service = PdfEditingService(db, storage=storage)

    def extract_page_images(
        self,
        document_id: uuid.UUID,
        page_number: int,
        current_user: User,
    ) -> dict:
        """Load owned PDF safely and extract structured image placement metadata for one page."""
        _, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        if page_number < 1 or page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {page_number}. Document has {expected_pages} page(s).",
            )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be inspected for images.",
                    )
                page_meta, placements = extract_page_images_from_fitz(fitz_doc, page_number)
                page_rect = fitz_doc[page_number - 1].rect
                serialized = [serialize_image_placement(p, page_rect) for p in placements]
                unique_xrefs = {p.xref for p in placements if p.xref > 0}
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Image extraction failed for doc=%s page=%s (%s)",
                document_id,
                page_number,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to extract images from PDF page.",
            ) from exc

        return {
            "document_id": document_id,
            "page_number": page_number,
            "page_width_pt": round(page_meta[0], 2),
            "page_height_pt": round(page_meta[1], 2),
            "page_rotation": page_meta[2],
            "total_images": len(serialized),
            "unique_resource_count": len(unique_xrefs),
            "images": serialized,
        }

    def get_image_preview_bytes(
        self,
        document_id: uuid.UUID,
        page_number: int,
        image_id: str,
        current_user: User,
    ) -> tuple[bytes, str]:
        """Return safe bounded PNG/JPEG bytes for displaying a single extracted placement in UI."""
        _, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        if page_number < 1 or page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {page_number}. Document has {expected_pages} page(s).",
            )

        with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
            if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF cannot be inspected for images.",
                )
            _, placements = extract_page_images_from_fitz(fitz_doc, page_number)
            target = next((p for p in placements if p.image_id == image_id), None)
            if target is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Requested image placement was not found on this page.",
                )
            img_bytes, _, media_type = extract_placement_image_bytes(fitz_doc, target)

        # Downscale huge embedded previews for safe UI rendering
        try:
            with Image.open(io.BytesIO(img_bytes)) as pil_img:
                w, h = pil_img.size
                if max(w, h) > _MAX_PREVIEW_DIM_PX:
                    pil_img.thumbnail((_MAX_PREVIEW_DIM_PX, _MAX_PREVIEW_DIM_PX), Image.Resampling.LANCZOS)
                    out = io.BytesIO()
                    fmt = "JPEG" if media_type == "image/jpeg" else "PNG"
                    pil_img.save(out, format=fmt)
                    return out.getvalue(), media_type
        except Exception:
            pass

        return img_bytes, media_type
