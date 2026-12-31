"""Authenticated backend PDF image editing engine (Step 4)."""

from collections import defaultdict, deque
from dataclasses import dataclass
import io
import json
import logging
import math
import threading
import time
import uuid

from fastapi import HTTPException, status
from PIL import Image, ImageOps
import pymupdf
from sqlalchemy.orm import Session

from app.models.user import User
from app.schemas.editing import (
    CropImageRequest,
    DeleteImageRequest,
    ImageCropMode,
    ImageTargetSelector,
    MoveImageRequest,
    ResizeImageRequest,
    RotateImageRequest,
)
from app.services.pdf_conversion_service import validate_image_bytes
from app.services.pdf_editing_service import PdfEditingService
from app.services.pdf_image_extraction_service import (
    InternalImagePlacement,
    extract_page_images_from_fitz,
    extract_placement_image_bytes,
    serialize_image_placement,
)
from app.services.pdf_organization_service import derive_output_name, sanitize_output_filename
from app.services.pdf_text_extraction_service import denormalize_box_rect
from app.services.storage_service import DocumentStorageBackend

logger = logging.getLogger(__name__)

MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB safety limit for image uploads
MAX_IMAGE_DIMENSION_PX = 8000
MAX_IMAGE_TOTAL_PIXELS = 25_000_000
MAX_IMAGE_EDITS_PER_MINUTE = 60
IMAGE_EDIT_RATE_WINDOW_SECONDS = 60.0


class PdfImageEditRateLimiter:
    """Thread-safe sliding-window per-user rate limiter for image edit mutations."""

    def __init__(
        self,
        max_requests: int = MAX_IMAGE_EDITS_PER_MINUTE,
        window_seconds: float = IMAGE_EDIT_RATE_WINDOW_SECONDS,
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_consume(self, user_id: uuid.UUID | str) -> None:
        key = str(user_id)
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded for PDF image editing. Please wait briefly and try again.",
                )
            bucket.append(now)

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


IMAGE_EDIT_RATE_LIMITER = PdfImageEditRateLimiter()


@dataclass(frozen=True)
class PreparedImagePayload:
    image_bytes: bytes
    pixel_width: int
    pixel_height: int
    detected_format: str
    has_transparency: bool
    normalized_exif: bool


def _validate_and_prepare_image_bytes(
    raw_bytes: bytes,
    *,
    opacity: float = 1.0,
) -> PreparedImagePayload:
    """Validate uploaded/extracted PNG, JPEG, or WebP bytes and apply opacity/EXIF normalization."""
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )
    if len(raw_bytes) > MAX_IMAGE_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Image file exceeds the maximum 10 MB limit.",
        )

    validated_img = validate_image_bytes(raw_bytes, ("JPEG", "PNG", "WEBP"))
    detected_format = (validated_img.format or "PNG").upper()
    width, height = validated_img.size
    validated_img.close()
    if width <= 0 or height <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image has invalid pixel dimensions.",
        )
    if width > MAX_IMAGE_DIMENSION_PX or height > MAX_IMAGE_DIMENSION_PX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Image dimensions ({width}x{height}) exceed maximum allowed "
                f"{MAX_IMAGE_DIMENSION_PX}px per edge."
            ),
        )
    if width * height > MAX_IMAGE_TOTAL_PIXELS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Image pixel count exceeds maximum supported resolution.",
        )

    with Image.open(io.BytesIO(raw_bytes)) as opened:
        exif_orientation = 1
        try:
            exif_orientation = int(opened.getexif().get(274, 1) or 1)
        except Exception:
            exif_orientation = 1
        has_alpha = (
            opened.mode in ("RGBA", "LA", "PA")
            or (opened.mode == "P" and "transparency" in opened.info)
        )

        needs_reencode = (
            detected_format == "WEBP"
            or opacity < 0.999
            or exif_orientation != 1
        )
        if not needs_reencode and detected_format in ("JPEG", "PNG"):
            return PreparedImagePayload(
                image_bytes=raw_bytes,
                pixel_width=width,
                pixel_height=height,
                detected_format=detected_format.lower(),
                has_transparency=has_alpha,
                normalized_exif=False,
            )

        transposed = ImageOps.exif_transpose(opened) if exif_orientation != 1 else opened
        out_w, out_h = transposed.size
        if opacity < 0.999 or has_alpha or detected_format == "WEBP":
            rgba = transposed.convert("RGBA")
            if opacity < 0.999:
                alpha_band = rgba.getchannel("A")
                alpha_band = alpha_band.point(lambda a: max(0, min(255, int(round(a * opacity)))))
                rgba.putalpha(alpha_band)
            out_buf = io.BytesIO()
            rgba.save(out_buf, format="PNG")
            return PreparedImagePayload(
                image_bytes=out_buf.getvalue(),
                pixel_width=out_w,
                pixel_height=out_h,
                detected_format="png",
                has_transparency=(has_alpha or opacity < 0.999),
                normalized_exif=(exif_orientation != 1),
            )

        # EXIF-rotated opaque JPEG without transparency: save crisp JPEG
        rgb = transposed.convert("RGB")
        out_buf = io.BytesIO()
        rgb.save(out_buf, format="JPEG", quality=95, subsampling=0)
        return PreparedImagePayload(
            image_bytes=out_buf.getvalue(),
            pixel_width=out_w,
            pixel_height=out_h,
            detected_format="jpeg",
            has_transparency=False,
            normalized_exif=(exif_orientation != 1),
        )


def _norm_box_area(box: tuple[float, float, float, float]) -> float:
    return max(0.0, box[2] - box[0]) * max(0.0, box[3] - box[1])


def _norm_intersection_area(
    a: tuple[float, float, float, float],
    b: tuple[float, float, float, float],
) -> float:
    ix0 = max(a[0], b[0])
    iy0 = max(a[1], b[1])
    ix1 = min(a[2], b[2])
    iy1 = min(a[3], b[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    return (ix1 - ix0) * (iy1 - iy0)


def _resolve_target_from_placements(
    placements: list[InternalImagePlacement],
    page_rect: pymupdf.Rect,
    selector: ImageTargetSelector,
) -> tuple[str, InternalImagePlacement | None, list[str], list[str]]:
    """Resolve an ImageTargetSelector deterministically against a page's extracted placements."""
    warnings: list[str] = []
    if selector.image_id:
        match = next((p for p in placements if p.image_id == selector.image_id), None)
        if match is not None:
            return "matched", match, [match.image_id], warnings
        warnings.append("Requested image_id was not found on this page.")
        return "not_found", None, [], warnings

    pw = max(float(page_rect.width), 1e-6)
    ph = max(float(page_rect.height), 1e-6)

    def _to_norm(bbox_pt: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
        return (bbox_pt[0] / pw, bbox_pt[1] / ph, bbox_pt[2] / pw, bbox_pt[3] / ph)

    if selector.point is not None:
        px = float(selector.point.x)
        py = float(selector.point.y)
        eps = 0.002
        hits = []
        for p in placements:
            nb = _to_norm(p.visible_bbox_pt)
            if (nb[0] - eps) <= px <= (nb[2] + eps) and (nb[1] - eps) <= py <= (nb[3] + eps):
                hits.append((p, _norm_box_area(nb)))
        if not hits:
            return "not_found", None, [], warnings
        if len(hits) == 1:
            return "matched", hits[0][0], [hits[0][0].image_id], warnings
        hits.sort(key=lambda item: item[1])
        warnings.append("Multiple overlapping image placements exist at the selected point.")
        return "ambiguous", None, [item[0].image_id for item in hits], warnings

    # selection_box resolution
    assert selector.selection_box is not None
    sel = (
        float(selector.selection_box.x),
        float(selector.selection_box.y),
        float(selector.selection_box.x + selector.selection_box.width),
        float(selector.selection_box.y + selector.selection_box.height),
    )
    sel_area = max(_norm_box_area(sel), 1e-9)
    scored: list[tuple[InternalImagePlacement, float, float]] = []
    for p in placements:
        nb = _to_norm(p.visible_bbox_pt)
        inter = _norm_intersection_area(nb, sel)
        if inter <= 0.0:
            continue
        p_area = max(_norm_box_area(nb), 1e-9)
        coverage = max(inter / p_area, inter / sel_area)
        iou = inter / max(p_area + sel_area - inter, 1e-9)
        if coverage >= 0.15 or iou >= 0.10:
            scored.append((p, iou, coverage))

    if not scored:
        return "not_found", None, [], warnings
    scored.sort(key=lambda item: (item[1], item[2]), reverse=True)
    if len(scored) == 1:
        return "matched", scored[0][0], [scored[0][0].image_id], warnings

    top_iou = scored[0][1]
    second_iou = scored[1][1]
    # Clear single leader when IoU strongly beats runner-up
    if top_iou >= 0.65 and top_iou >= second_iou * 1.6:
        return "matched", scored[0][0], [scored[0][0].image_id], warnings

    warnings.append("Selection box overlaps multiple image placements.")
    return "ambiguous", None, [item[0].image_id for item in scored], warnings


def _shrink_redact_away_from_neighbors(
    target_unrot: pymupdf.Rect,
    siblings_unrot: list[pymupdf.Rect],
) -> pymupdf.Rect:
    """
    Slightly inset edges that touch or nearly touch unrelated image placements so
    PDF_REDACT_IMAGE_REMOVE targets only the selected placement cleanly.
    """
    x0, y0, x1, y1 = (
        float(target_unrot.x0),
        float(target_unrot.y0),
        float(target_unrot.x1),
        float(target_unrot.y1),
    )
    pad = min(0.5, max(0.05, min(x1 - x0, y1 - y0) * 0.01))
    # Default safe micro-inset on interior so boundary touching doesn't hit neighbors
    if (x1 - x0) > 2.0 and (y1 - y0) > 2.0:
        for sib in siblings_unrot:
            # Skip truly overlapping siblings; handle boundary/near-boundary touches
            inter = pymupdf.Rect(x0, y0, x1, y1) & sib
            if not inter.is_empty and inter.width > 1.0 and inter.height > 1.0:
                continue
            if abs(sib.x1 - x0) <= 1.0:
                x0 = min(x1 - 0.5, x0 + pad)
            if abs(sib.x0 - x1) <= 1.0:
                x1 = max(x0 + 0.5, x1 - pad)
            if abs(sib.y1 - y0) <= 1.0:
                y0 = min(y1 - 0.5, y0 + pad)
            if abs(sib.y0 - y1) <= 1.0:
                y1 = max(y0 + 0.5, y1 - pad)
    return pymupdf.Rect(x0, y0, x1, y1)


def _apply_safe_placement_removal_and_insert(
    fitz_doc: pymupdf.Document,
    page_number: int,
    target: InternalImagePlacement | None,
    all_placements: list[InternalImagePlacement],
    insert_fn=None,
) -> None:
    """
    Safely derotate page temporarily if rotated (avoiding PyMuPDF rotated-page redaction
    skipping), remove ONLY the target placement while keeping sibling placements/text/vectors
    intact, execute optional insertion callback in unrotated coordinates, and restore rotation.
    """
    page = fitz_doc[page_number - 1]
    saved_rot = int(page.rotation or 0)
    rot_matrix = page.rotation_matrix
    derot_matrix = page.derotation_matrix

    if saved_rot:
        page.set_rotation(0)

    if target is not None:
        siblings = [
            pymupdf.Rect(p.unrotated_visible_bbox_pt)
            for p in all_placements
            if p.image_id != target.image_id
        ]
        redact_rect = _shrink_redact_away_from_neighbors(
            pymupdf.Rect(target.unrotated_visible_bbox_pt),
            siblings,
        )
        page.add_redact_annot(redact_rect, fill=None)
        page.apply_redactions(
            images=pymupdf.PDF_REDACT_IMAGE_REMOVE,
            text=pymupdf.PDF_REDACT_TEXT_NONE,
            graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
        )

    if insert_fn is not None:
        insert_fn(page, saved_rot, rot_matrix, derot_matrix)

    if saved_rot:
        page.set_rotation(saved_rot)


def _insert_visual_image_on_page(
    page: pymupdf.Page,
    saved_rot: int,
    derot_matrix: pymupdf.Matrix,
    dest_vis_rect: pymupdf.Rect,
    image_bytes: bytes,
    *,
    visual_rotation_cw: float = 0.0,
    keep_proportion: bool = False,
) -> None:
    """
    Insert an image at visual page coordinates `dest_vis_rect` with desired clockwise visual
    rotation relative to upright. Handles both orthogonal (0/90/180/270) and arbitrary angles.
    """
    dest_vis_rect = dest_vis_rect & page.rect if saved_rot == 0 else dest_vis_rect
    # Normalize angle into [0, 360)
    cw_mod = visual_rotation_cw % 360.0
    nearest_right = round(cw_mod / 90.0) * 90 % 360
    is_orthogonal = abs(cw_mod - nearest_right) < 1e-3 or abs(cw_mod - 360.0) < 1e-3

    bytes_to_insert = image_bytes
    effective_cw = float(nearest_right if abs(cw_mod - 360.0) >= 1e-3 else 0)

    if not is_orthogonal:
        # Pre-rotate image pixels in RGBA space for crisp non-orthogonal angles without black fill
        with Image.open(io.BytesIO(image_bytes)) as im:
            rgba = im.convert("RGBA")
            rotated = rgba.rotate(
                -cw_mod,
                resample=Image.Resampling.BICUBIC,
                expand=True,
                fillcolor=(0, 0, 0, 0),
            )
            out = io.BytesIO()
            rotated.save(out, format="PNG")
            bytes_to_insert = out.getvalue()
        effective_cw = 0.0

    # PyMuPDF insert_image uses CCW degrees while PDF /Rotate uses CW degrees:
    # visual_cw = (page_rot_cw - insert_ccw) % 360 => insert_ccw = (page_rot_cw - visual_cw) % 360
    insert_ccw = int(round((saved_rot - effective_cw) % 360))
    dest_unrot_rect = dest_vis_rect * derot_matrix
    page.insert_image(
        dest_unrot_rect,
        stream=bytes_to_insert,
        rotate=insert_ccw,
        keep_proportion=keep_proportion,
        overlay=True,
    )


def _clamp_box_into_page(
    x0: float,
    y0: float,
    w: float,
    h: float,
    page_w: float,
    page_h: float,
    *,
    strict_explicit_origin: bool = False,
) -> tuple[pymupdf.Rect, list[str]]:
    warnings: list[str] = []
    if w <= 0.5 or h <= 0.5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Resulting image dimensions are too small to place on the page.",
        )
    if x0 < -1e-4 or y0 < -1e-4 or x0 >= page_w or y0 >= page_h:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Target image position lies outside the page boundaries.",
        )

    clamped_x0 = max(0.0, float(x0))
    clamped_y0 = max(0.0, float(y0))
    if clamped_x0 + w > page_w + 1.0 or clamped_y0 + h > page_h + 1.0:
        if strict_explicit_origin:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Target image box exceeds the page boundaries.",
            )
        if clamped_x0 + w > page_w:
            clamped_x0 = max(0.0, page_w - min(w, page_w))
            w = min(w, page_w)
            warnings.append("Adjusted horizontal placement slightly to remain within page bounds.")
        if clamped_y0 + h > page_h:
            clamped_y0 = max(0.0, page_h - min(h, page_h))
            h = min(h, page_h)
            warnings.append("Adjusted vertical placement slightly to remain within page bounds.")

    return pymupdf.Rect(clamped_x0, clamped_y0, clamped_x0 + w, clamped_y0 + h), warnings


def _find_updated_placement(
    fitz_bytes: bytes,
    page_number: int,
    expected_vis_rect: pymupdf.Rect,
    before_ids: set[str],
) -> tuple[dict | None, str | None]:
    """Re-open edited PDF bytes cleanly and find the newly placed/updated image summary."""
    with pymupdf.open(stream=fitz_bytes, filetype="pdf") as check_doc:
        _, placements = extract_page_images_from_fitz(check_doc, page_number)
        page_rect = check_doc[page_number - 1].rect
        candidates = [p for p in placements if p.image_id not in before_ids] or placements
        if not candidates:
            return None, None
        ex = (expected_vis_rect.x0, expected_vis_rect.y0, expected_vis_rect.x1, expected_vis_rect.y1)
        best = max(
            candidates,
            key=lambda p: _norm_intersection_area(p.visible_bbox_pt, ex)
            / max(_norm_box_area(p.visible_bbox_pt) + _norm_box_area(ex) - _norm_intersection_area(p.visible_bbox_pt, ex), 1e-6),
        )
        return serialize_image_placement(best, page_rect), best.image_id


class PdfImageEditingService:
    """Service orchestrating authenticated PDF image resolution and document mutations."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
        rate_limiter: PdfImageEditRateLimiter | None = None,
    ) -> None:
        self.db = db
        self.editing_service = PdfEditingService(db, storage=storage)
        self.rate_limiter = rate_limiter or IMAGE_EDIT_RATE_LIMITER

    def _load_owned_pdf(
        self,
        document_id: uuid.UUID,
        page_number: int,
        current_user: User,
    ) -> tuple[object, bytes, int]:
        source_doc, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        if page_number < 1 or page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {page_number}. Document has {expected_pages} page(s).",
            )
        return source_doc, raw_bytes, expected_pages

    def _load_and_resolve_single_target(
        self,
        fitz_doc: pymupdf.Document,
        selector: ImageTargetSelector,
        expected_pages: int,
    ) -> tuple[pymupdf.Rect, list[InternalImagePlacement], InternalImagePlacement]:
        if selector.page_number < 1 or selector.page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {selector.page_number}. Document has {expected_pages} page(s).",
            )
        page_rect = fitz_doc[selector.page_number - 1].rect
        _, placements = extract_page_images_from_fitz(fitz_doc, selector.page_number)
        match_status, target, candidates, _ = _resolve_target_from_placements(
            placements, page_rect, selector
        )
        if match_status == "not_found" or target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No matching image placement was found on the selected page.",
            )
        if match_status == "ambiguous":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Target selection matched multiple image placements. "
                    f"Specify one of: {', '.join(candidates[:5])}"
                ),
            )
        return page_rect, placements, target

    def resolve_image_target(
        self,
        document_id: uuid.UUID,
        selector: ImageTargetSelector,
        current_user: User,
    ) -> dict:
        _, raw_bytes, expected_pages = self._load_owned_pdf(
            document_id, selector.page_number, current_user
        )
        with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
            if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF cannot be inspected for images.",
                )
            page_rect = fitz_doc[selector.page_number - 1].rect
            _, placements = extract_page_images_from_fitz(fitz_doc, selector.page_number)
            match_status, target, candidate_ids, warnings = _resolve_target_from_placements(
                placements, page_rect, selector
            )
            serialized = serialize_image_placement(target, page_rect) if target else None

        return {
            "document_id": document_id,
            "page_number": selector.page_number,
            "match_status": match_status,
            "image": serialized,
            "candidate_image_ids": candidate_ids,
            "warnings": warnings,
        }

    def _finalize_and_persist(
        self,
        source_doc,
        fitz_doc: pymupdf.Document,
        current_user: User,
        operation: str,
        affected_page: int,
        target_image_id: str | None,
        expected_vis_rect: pymupdf.Rect | None,
        before_ids: set[str],
        warnings: list[str],
        message: str,
        output_filename: str | None,
    ) -> dict:
        edited_bytes = fitz_doc.tobytes(garbage=3, deflate=True)
        resolved_filename = sanitize_output_filename(
            output_filename,
            derive_output_name(source_doc.original_filename, "edited"),
        )
        saved_doc = self.editing_service._validate_and_persist_edited_pdf(
            source_doc_id=source_doc.id,
            current_user=current_user,
            edited_bytes=edited_bytes,
            target_filename=resolved_filename,
        )

        updated_image = None
        new_target_id = target_image_id
        if expected_vis_rect is not None:
            updated_image, matched_id = _find_updated_placement(
                edited_bytes, affected_page, expected_vis_rect, before_ids
            )
            if matched_id:
                new_target_id = matched_id

        return {
            "document_id": saved_doc.id,
            "operation": operation,
            "original_filename": source_doc.original_filename,
            "edited_filename": saved_doc.original_filename,
            "original_file_size": source_doc.file_size,
            "edited_file_size": saved_doc.file_size,
            "page_count": saved_doc.page_count,
            "affected_page": affected_page,
            "target_image_id": new_target_id,
            "updated_image": updated_image,
            "warnings": warnings,
            "message": message,
            "document": saved_doc,
        }

    def add_image(
        self,
        document_id: uuid.UUID,
        raw_image_bytes: bytes,
        page_number: int,
        x: float,
        y: float,
        width: float,
        height: float,
        current_user: User,
        *,
        opacity: float = 1.0,
        rotation: float = 0.0,
        keep_aspect_ratio: bool = True,
        output_filename: str | None = None,
    ) -> dict:
        if (
            not math.isfinite(x)
            or not math.isfinite(y)
            or not math.isfinite(width)
            or not math.isfinite(height)
            or x < 0.0
            or x > 1.0
            or y < 0.0
            or y > 1.0
            or width <= 0.0
            or width > 1.0
            or height <= 0.0
            or height > 1.0
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Image normalized position and size must lie within valid [0.0, 1.0] bounds.",
            )
        if not math.isfinite(opacity) or opacity < 0.05 or opacity > 1.0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Opacity must be between 0.05 and 1.0.",
            )
        if not math.isfinite(rotation) or rotation < -360.0 or rotation > 360.0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Rotation must be between -360.0 and 360.0 degrees.",
            )

        self.rate_limiter.check_and_consume(current_user.id)
        prepared = _validate_and_prepare_image_bytes(raw_image_bytes, opacity=opacity)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, page_number, current_user
        )
        warnings: list[str] = []
        if prepared.normalized_exif:
            warnings.append("Normalized EXIF orientation before placing image.")

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF cannot be modified.",
                )
            page_rect = fitz_doc[page_number - 1].rect
            _, before_placements = extract_page_images_from_fitz(fitz_doc, page_number)
            before_ids = {p.image_id for p in before_placements}

            req_rect = denormalize_box_rect(x, y, width, height, page_rect)
            box_w = req_rect.width
            box_h = req_rect.height

            if keep_aspect_ratio:
                img_aspect = prepared.pixel_width / max(prepared.pixel_height, 1)
                cw_mod = rotation % 360.0
                if abs(cw_mod - 90.0) < 1e-3 or abs(cw_mod - 270.0) < 1e-3:
                    img_aspect = 1.0 / max(img_aspect, 1e-6)
                elif abs(cw_mod) > 1e-3 and abs(cw_mod - 180.0) > 1e-3:
                    rad = math.radians(cw_mod)
                    rw = prepared.pixel_width * abs(math.cos(rad)) + prepared.pixel_height * abs(math.sin(rad))
                    rh = prepared.pixel_width * abs(math.sin(rad)) + prepared.pixel_height * abs(math.cos(rad))
                    img_aspect = rw / max(rh, 1.0)
                if box_w / max(box_h, 1e-6) > img_aspect:
                    box_w = box_h * img_aspect
                else:
                    box_h = box_w / max(img_aspect, 1e-6)

            dest_vis_rect, clamp_warns = _clamp_box_into_page(
                req_rect.x0, req_rect.y0, box_w, box_h, page_rect.width, page_rect.height
            )
            warnings.extend(clamp_warns)

            def _do_insert(page, saved_rot, _, derot_matrix):
                _insert_visual_image_on_page(
                    page,
                    saved_rot,
                    derot_matrix,
                    dest_vis_rect,
                    prepared.image_bytes,
                    visual_rotation_cw=rotation,
                    keep_proportion=keep_aspect_ratio,
                )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                page_number,
                target=None,
                all_placements=before_placements,
                insert_fn=_do_insert,
            )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="add",
                affected_page=page_number,
                target_image_id=None,
                expected_vis_rect=dest_vis_rect,
                before_ids=before_ids,
                warnings=warnings,
                message="Image added to PDF successfully.",
                output_filename=output_filename,
            )

    def move_image(
        self,
        document_id: uuid.UUID,
        request: MoveImageRequest,
        current_user: User,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, request.selector.page_number, current_user
        )
        warnings: list[str] = []

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            page_rect, placements, target = self._load_and_resolve_single_target(
                fitz_doc, request.selector, expected_pages
            )
            before_ids = {p.image_id for p in placements}
            orig_w = target.visible_bbox_pt[2] - target.visible_bbox_pt[0]
            orig_h = target.visible_bbox_pt[3] - target.visible_bbox_pt[1]
            dest_vis_rect, clamp_warns = _clamp_box_into_page(
                request.x * page_rect.width,
                request.y * page_rect.height,
                orig_w,
                orig_h,
                page_rect.width,
                page_rect.height,
            )
            warnings.extend(clamp_warns)

            raw_img, _, _ = extract_placement_image_bytes(fitz_doc, target)
            if target.occurrence_count > 1:
                warnings.append(
                    "Only the selected placement was moved; sibling placements sharing the underlying image resource remain unchanged."
                )

            def _do_insert(page, saved_rot, _, derot_matrix):
                if target.is_clipped:
                    # Preserve non-destructive visible crop proportionally when moving clipped image
                    ux0, uy0, ux1, uy1 = target.unclipped_bbox_pt
                    vx0, vy0, vx1, vy1 = target.visible_bbox_pt
                    uw = max(ux1 - ux0, 1e-4)
                    uh = max(uy1 - uy0, 1e-4)
                    with pymupdf.open() as scratch:
                        sp = scratch.new_page(width=uw, height=uh)
                        sp.insert_image(
                            pymupdf.Rect(0, 0, uw, uh),
                            stream=raw_img,
                            rotate=int((-round(target.rotation_deg)) % 360),
                            keep_proportion=False,
                        )
                        clip_rect = pymupdf.Rect(
                            max(0.0, vx0 - ux0),
                            max(0.0, vy0 - uy0),
                            min(uw, vx1 - ux0),
                            min(uh, vy1 - uy0),
                        )
                        page.show_pdf_page(
                            dest_vis_rect * derot_matrix,
                            scratch,
                            0,
                            clip=clip_rect,
                            rotate=saved_rot % 360,
                        )
                else:
                    _insert_visual_image_on_page(
                        page,
                        saved_rot,
                        derot_matrix,
                        dest_vis_rect,
                        raw_img,
                        visual_rotation_cw=target.rotation_deg,
                        keep_proportion=False,
                    )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                request.selector.page_number,
                target=target,
                all_placements=placements,
                insert_fn=_do_insert,
            )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="move",
                affected_page=request.selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=dest_vis_rect,
                before_ids=before_ids,
                warnings=warnings,
                message="Image placement moved successfully.",
                output_filename=request.output_filename,
            )

    def resize_image(
        self,
        document_id: uuid.UUID,
        request: ResizeImageRequest,
        current_user: User,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, request.selector.page_number, current_user
        )
        warnings: list[str] = []

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            page_rect, placements, target = self._load_and_resolve_single_target(
                fitz_doc, request.selector, expected_pages
            )
            before_ids = {p.image_id for p in placements}
            orig_w = max(target.visible_bbox_pt[2] - target.visible_bbox_pt[0], 1e-4)
            orig_h = max(target.visible_bbox_pt[3] - target.visible_bbox_pt[1], 1e-4)

            req_w_pt = request.width * page_rect.width
            req_h_pt = request.height * page_rect.height
            if request.keep_aspect_ratio:
                orig_aspect = orig_w / orig_h
                if req_w_pt / max(req_h_pt, 1e-6) > orig_aspect:
                    final_w = req_h_pt * orig_aspect
                    final_h = req_h_pt
                else:
                    final_w = req_w_pt
                    final_h = req_w_pt / max(orig_aspect, 1e-6)
            else:
                final_w = req_w_pt
                final_h = req_h_pt

            origin_x = (
                request.x * page_rect.width
                if request.x is not None
                else target.visible_bbox_pt[0]
            )
            origin_y = (
                request.y * page_rect.height
                if request.y is not None
                else target.visible_bbox_pt[1]
            )
            dest_vis_rect, clamp_warns = _clamp_box_into_page(
                origin_x,
                origin_y,
                final_w,
                final_h,
                page_rect.width,
                page_rect.height,
                strict_explicit_origin=(request.x is not None and request.y is not None),
            )
            warnings.extend(clamp_warns)
            raw_img, _, _ = extract_placement_image_bytes(fitz_doc, target)

            def _do_insert(page, saved_rot, _, derot_matrix):
                if target.is_clipped:
                    ux0, uy0, ux1, uy1 = target.unclipped_bbox_pt
                    vx0, vy0, vx1, vy1 = target.visible_bbox_pt
                    uw = max(ux1 - ux0, 1e-4)
                    uh = max(uy1 - uy0, 1e-4)
                    with pymupdf.open() as scratch:
                        sp = scratch.new_page(width=uw, height=uh)
                        sp.insert_image(
                            pymupdf.Rect(0, 0, uw, uh),
                            stream=raw_img,
                            rotate=int((-round(target.rotation_deg)) % 360),
                            keep_proportion=False,
                        )
                        clip_rect = pymupdf.Rect(
                            max(0.0, vx0 - ux0),
                            max(0.0, vy0 - uy0),
                            min(uw, vx1 - ux0),
                            min(uh, vy1 - uy0),
                        )
                        page.show_pdf_page(
                            dest_vis_rect * derot_matrix,
                            scratch,
                            0,
                            clip=clip_rect,
                            rotate=saved_rot % 360,
                        )
                else:
                    _insert_visual_image_on_page(
                        page,
                        saved_rot,
                        derot_matrix,
                        dest_vis_rect,
                        raw_img,
                        visual_rotation_cw=target.rotation_deg,
                        keep_proportion=False,
                    )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                request.selector.page_number,
                target=target,
                all_placements=placements,
                insert_fn=_do_insert,
            )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="resize",
                affected_page=request.selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=dest_vis_rect,
                before_ids=before_ids,
                warnings=warnings,
                message="Image placement resized successfully.",
                output_filename=request.output_filename,
            )

    def crop_image(
        self,
        document_id: uuid.UUID,
        request: CropImageRequest,
        current_user: User,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, request.selector.page_number, current_user
        )
        warnings: list[str] = []

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            page_rect, placements, target = self._load_and_resolve_single_target(
                fitz_doc, request.selector, expected_pages
            )
            before_ids = {p.image_id for p in placements}
            vx0, vy0, vx1, vy1 = target.visible_bbox_pt
            vw = max(vx1 - vx0, 1e-4)
            vh = max(vy1 - vy0, 1e-4)

            cb = request.crop_box
            dest_vis_rect = pymupdf.Rect(
                vx0 + cb.x * vw,
                vy0 + cb.y * vh,
                vx0 + min(1.0, cb.x + cb.width) * vw,
                vy0 + min(1.0, cb.y + cb.height) * vh,
            )
            if dest_vis_rect.width < 1.0 or dest_vis_rect.height < 1.0:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Crop region is too small (less than 1 PDF point).",
                )

            raw_img, ext, _ = extract_placement_image_bytes(fitz_doc, target)
            crop_mode: ImageCropMode = request.crop_mode

            def _do_insert(page, saved_rot, _, derot_matrix):
                if crop_mode == "clip":
                    ux0, uy0, ux1, uy1 = target.unclipped_bbox_pt
                    uw = max(ux1 - ux0, 1e-4)
                    uh = max(uy1 - uy0, 1e-4)
                    with pymupdf.open() as scratch:
                        sp = scratch.new_page(width=uw, height=uh)
                        cw_mod = target.rotation_deg % 360.0
                        nearest_right = round(cw_mod / 90.0) * 90 % 360
                        is_ortho = abs(cw_mod - nearest_right) < 1e-3 or abs(cw_mod - 360.0) < 1e-3
                        if is_ortho:
                            eff_cw = nearest_right if abs(cw_mod - 360.0) >= 1e-3 else 0
                            sp.insert_image(
                                pymupdf.Rect(0, 0, uw, uh),
                                stream=raw_img,
                                rotate=int((-eff_cw) % 360),
                                keep_proportion=False,
                            )
                        else:
                            with Image.open(io.BytesIO(raw_img)) as im:
                                rot_rgba = im.convert("RGBA").rotate(
                                    -cw_mod,
                                    resample=Image.Resampling.BICUBIC,
                                    expand=True,
                                    fillcolor=(0, 0, 0, 0),
                                )
                                tmp = io.BytesIO()
                                rot_rgba.save(tmp, format="PNG")
                            sp.insert_image(
                                pymupdf.Rect(0, 0, uw, uh),
                                stream=tmp.getvalue(),
                                keep_proportion=False,
                            )
                        clip_scratch_rect = pymupdf.Rect(
                            (vx0 - ux0) + cb.x * vw,
                            (vy0 - uy0) + cb.y * vh,
                            (vx0 - ux0) + min(1.0, cb.x + cb.width) * vw,
                            (vy0 - uy0) + min(1.0, cb.y + cb.height) * vh,
                        )
                        page.show_pdf_page(
                            dest_vis_rect * derot_matrix,
                            scratch,
                            0,
                            clip=clip_scratch_rect,
                            rotate=saved_rot % 360,
                        )
                else:
                    # Permanent crop: physically slice pixels and emit clean cropped image
                    with Image.open(io.BytesIO(raw_img)) as im:
                        # Bring to visual orientation before applying normalized crop box
                        working = im
                        cw_mod = target.rotation_deg % 360.0
                        if abs(cw_mod) > 1e-3 and abs(cw_mod - 360.0) > 1e-3:
                            working = working.convert("RGBA").rotate(
                                -cw_mod,
                                resample=Image.Resampling.BICUBIC,
                                expand=True,
                                fillcolor=(0, 0, 0, 0),
                            )
                        # If previously clipped in PDF, slice down to visible fraction first
                        if target.is_clipped:
                            ux0, uy0, ux1, uy1 = target.unclipped_bbox_pt
                            uw = max(ux1 - ux0, 1e-4)
                            uh = max(uy1 - uy0, 1e-4)
                            pw, ph = working.size
                            vx_rel0 = max(0, int(round(((vx0 - ux0) / uw) * pw)))
                            vy_rel0 = max(0, int(round(((vy0 - uy0) / uh) * ph)))
                            vx_rel1 = min(pw, max(vx_rel0 + 1, int(round(((vx1 - ux0) / uw) * pw))))
                            vy_rel1 = min(ph, max(vy_rel0 + 1, int(round(((vy1 - uy0) / uh) * ph))))
                            working = working.crop((vx_rel0, vy_rel0, vx_rel1, vy_rel1))

                        pw, ph = working.size
                        px0 = max(0, int(round(cb.x * pw)))
                        py0 = max(0, int(round(cb.y * ph)))
                        px1 = min(pw, max(px0 + 1, int(round((cb.x + cb.width) * pw))))
                        py1 = min(ph, max(py0 + 1, int(round((cb.y + cb.height) * ph))))
                        if (px1 - px0) < 1 or (py1 - py0) < 1:
                            raise HTTPException(
                                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                                detail="Cropped image area has zero pixels.",
                            )
                        cropped = working.crop((px0, py0, px1, py1))
                        out_buf = io.BytesIO()
                        has_alpha = cropped.mode in ("RGBA", "LA", "PA")
                        if ext in ("jpg", "jpeg") and not has_alpha and abs(cw_mod) < 1e-3:
                            cropped.convert("RGB").save(out_buf, format="JPEG", quality=95, subsampling=0)
                        else:
                            cropped.save(out_buf, format="PNG")
                        perm_bytes = out_buf.getvalue()

                    _insert_visual_image_on_page(
                        page,
                        saved_rot,
                        derot_matrix,
                        dest_vis_rect,
                        perm_bytes,
                        visual_rotation_cw=0.0,
                        keep_proportion=False,
                    )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                request.selector.page_number,
                target=target,
                all_placements=placements,
                insert_fn=_do_insert,
            )

            mode_label = "non-destructively clipped" if crop_mode == "clip" else "permanently cropped"
            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="crop",
                affected_page=request.selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=dest_vis_rect,
                before_ids=before_ids,
                warnings=warnings,
                message=f"Image {mode_label} successfully.",
                output_filename=request.output_filename,
            )

    def rotate_image(
        self,
        document_id: uuid.UUID,
        request: RotateImageRequest,
        current_user: User,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, request.selector.page_number, current_user
        )
        warnings: list[str] = []

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            page_rect, placements, target = self._load_and_resolve_single_target(
                fitz_doc, request.selector, expected_pages
            )
            before_ids = {p.image_id for p in placements}
            vx0, vy0, vx1, vy1 = target.visible_bbox_pt
            vw = max(vx1 - vx0, 1e-4)
            vh = max(vy1 - vy0, 1e-4)
            cx = (vx0 + vx1) / 2.0
            cy = (vy0 + vy1) / 2.0

            rel_cw = float(request.angle) % 360.0
            nearest_rel = round(rel_cw / 90.0) * 90 % 360
            is_rel_ortho = abs(rel_cw - nearest_rel) < 1e-3 or abs(rel_cw - 360.0) < 1e-3

            if is_rel_ortho:
                eff_rel = nearest_rel if abs(rel_cw - 360.0) >= 1e-3 else 0
                new_w, new_h = (vh, vw) if eff_rel in (90, 270) else (vw, vh)
                new_vis_angle_cw = (target.rotation_deg + eff_rel) % 360.0
                use_raw_ortho = True
            else:
                rad = math.radians(rel_cw)
                new_w = vw * abs(math.cos(rad)) + vh * abs(math.sin(rad))
                new_h = vw * abs(math.sin(rad)) + vh * abs(math.cos(rad))
                new_vis_angle_cw = rel_cw
                use_raw_ortho = False

            dest_vis_rect, clamp_warns = _clamp_box_into_page(
                cx - new_w / 2.0,
                cy - new_h / 2.0,
                new_w,
                new_h,
                page_rect.width,
                page_rect.height,
            )
            warnings.extend(clamp_warns)

            raw_img, _, _ = extract_placement_image_bytes(fitz_doc, target)

            def _do_insert(page, saved_rot, _, derot_matrix):
                if use_raw_ortho:
                    if target.is_clipped:
                        ux0, uy0, ux1, uy1 = target.unclipped_bbox_pt
                        uw = max(ux1 - ux0, 1e-4)
                        uh = max(uy1 - uy0, 1e-4)
                        with Image.open(io.BytesIO(raw_img)) as im:
                            rgba = im.convert("RGBA")
                            pw, ph = rgba.size
                            vx_rel0 = max(0, int(round(((vx0 - ux0) / uw) * pw)))
                            vy_rel0 = max(0, int(round(((vy0 - uy0) / uh) * ph)))
                            vx_rel1 = min(pw, max(vx_rel0 + 1, int(round(((vx1 - ux0) / uw) * pw))))
                            vy_rel1 = min(ph, max(vy_rel0 + 1, int(round(((vy1 - uy0) / uh) * ph))))
                            cropped = rgba.crop((vx_rel0, vy_rel0, vx_rel1, vy_rel1))
                            out_buf = io.BytesIO()
                            cropped.save(out_buf, format="PNG")
                            img_to_place = out_buf.getvalue()
                        _insert_visual_image_on_page(
                            page,
                            saved_rot,
                            derot_matrix,
                            dest_vis_rect,
                            img_to_place,
                            visual_rotation_cw=new_vis_angle_cw,
                            keep_proportion=False,
                        )
                    else:
                        _insert_visual_image_on_page(
                            page,
                            saved_rot,
                            derot_matrix,
                            dest_vis_rect,
                            raw_img,
                            visual_rotation_cw=new_vis_angle_cw,
                            keep_proportion=False,
                        )
                else:
                    # First orient extracted pixels to current visual appearance, then apply relative arbitrary angle
                    with Image.open(io.BytesIO(raw_img)) as im:
                        working = im.convert("RGBA")
                        if abs(target.rotation_deg) > 1e-3 and abs(target.rotation_deg - 360.0) > 1e-3:
                            working = working.rotate(
                                -target.rotation_deg,
                                resample=Image.Resampling.BICUBIC,
                                expand=True,
                                fillcolor=(0, 0, 0, 0),
                            )
                        rotated = working.rotate(
                            -rel_cw,
                            resample=Image.Resampling.BICUBIC,
                            expand=True,
                            fillcolor=(0, 0, 0, 0),
                        )
                        out = io.BytesIO()
                        rotated.save(out, format="PNG")
                        arb_bytes = out.getvalue()
                    _insert_visual_image_on_page(
                        page,
                        saved_rot,
                        derot_matrix,
                        dest_vis_rect,
                        arb_bytes,
                        visual_rotation_cw=0.0,
                        keep_proportion=True,
                    )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                request.selector.page_number,
                target=target,
                all_placements=placements,
                insert_fn=_do_insert,
            )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="rotate",
                affected_page=request.selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=dest_vis_rect,
                before_ids=before_ids,
                warnings=warnings,
                message=f"Image rotated by {request.angle:g}° successfully.",
                output_filename=request.output_filename,
            )

    def replace_image(
        self,
        document_id: uuid.UUID,
        selector: ImageTargetSelector,
        raw_image_bytes: bytes,
        current_user: User,
        *,
        replace_all_shared: bool = False,
        keep_aspect_ratio: bool = True,
        output_filename: str | None = None,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        prepared = _validate_and_prepare_image_bytes(raw_image_bytes, opacity=1.0)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, selector.page_number, current_user
        )
        warnings: list[str] = []
        if prepared.normalized_exif:
            warnings.append("Normalized EXIF orientation before replacing image.")

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            _, placements, target = self._load_and_resolve_single_target(
                fitz_doc, selector, expected_pages
            )
            before_ids = {p.image_id for p in placements}
            target_xref = target.xref

            def _compute_fit_rect(pl: InternalImagePlacement) -> pymupdf.Rect:
                vx0, vy0, vx1, vy1 = pl.visible_bbox_pt
                bw = max(vx1 - vx0, 1.0)
                bh = max(vy1 - vy0, 1.0)
                if not keep_aspect_ratio:
                    return pymupdf.Rect(vx0, vy0, vx1, vy1)
                new_aspect = prepared.pixel_width / max(prepared.pixel_height, 1)
                if bw / bh > new_aspect:
                    fw = bh * new_aspect
                    fh = bh
                else:
                    fw = bw
                    fh = bw / max(new_aspect, 1e-6)
                cx = (vx0 + vx1) / 2.0
                cy = (vy0 + vy1) / 2.0
                return pymupdf.Rect(cx - fw / 2.0, cy - fh / 2.0, cx + fw / 2.0, cy + fh / 2.0)

            primary_dest_rect = _compute_fit_rect(target)

            if not replace_all_shared:
                if target.occurrence_count > 1:
                    warnings.append(
                        "Replaced only the selected image placement; sibling placements sharing this resource were preserved."
                    )

                def _do_insert_single(page, saved_rot, _, derot_matrix):
                    _insert_visual_image_on_page(
                        page,
                        saved_rot,
                        derot_matrix,
                        primary_dest_rect,
                        prepared.image_bytes,
                        visual_rotation_cw=0.0,
                        keep_proportion=keep_aspect_ratio,
                    )

                _apply_safe_placement_removal_and_insert(
                    fitz_doc,
                    selector.page_number,
                    target=target,
                    all_placements=placements,
                    insert_fn=_do_insert_single,
                )
            else:
                if target_xref <= 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot perform shared-resource replacement on an unindexed inline image.",
                    )
                replaced_total = 0
                for pno in range(1, len(fitz_doc) + 1):
                    _, page_pls = extract_page_images_from_fitz(fitz_doc, pno)
                    matching = [pl for pl in page_pls if pl.xref == target_xref]
                    if not matching:
                        continue
                    replaced_total += len(matching)
                    page = fitz_doc[pno - 1]
                    saved_rot = int(page.rotation or 0)
                    derot_matrix = page.derotation_matrix
                    siblings = [
                        pymupdf.Rect(pl.unrotated_visible_bbox_pt)
                        for pl in page_pls
                        if pl.xref != target_xref
                    ]
                    if saved_rot:
                        page.set_rotation(0)
                    for pl in matching:
                        redact_rect = _shrink_redact_away_from_neighbors(
                            pymupdf.Rect(pl.unrotated_visible_bbox_pt), siblings
                        )
                        page.add_redact_annot(redact_rect, fill=None)
                    page.apply_redactions(
                        images=pymupdf.PDF_REDACT_IMAGE_REMOVE,
                        text=pymupdf.PDF_REDACT_TEXT_NONE,
                        graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                    )
                    for pl in matching:
                        _insert_visual_image_on_page(
                            page,
                            saved_rot,
                            derot_matrix,
                            _compute_fit_rect(pl),
                            prepared.image_bytes,
                            visual_rotation_cw=0.0,
                            keep_proportion=keep_aspect_ratio,
                        )
                    if saved_rot:
                        page.set_rotation(saved_rot)
                if replaced_total > 1:
                    warnings.append(
                        f"Replaced {replaced_total} occurrences sharing resource xref {target_xref}."
                    )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="replace",
                affected_page=selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=primary_dest_rect,
                before_ids=before_ids,
                warnings=warnings,
                message="Image replaced successfully.",
                output_filename=output_filename,
            )

    def delete_image(
        self,
        document_id: uuid.UUID,
        request: DeleteImageRequest,
        current_user: User,
    ) -> dict:
        self.rate_limiter.check_and_consume(current_user.id)
        source_doc, pdf_bytes, expected_pages = self._load_owned_pdf(
            document_id, request.selector.page_number, current_user
        )
        warnings: list[str] = []

        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
            _, placements, target = self._load_and_resolve_single_target(
                fitz_doc, request.selector, expected_pages
            )
            before_count = len(placements)
            if target.occurrence_count > 1:
                warnings.append(
                    "Deleted only the targeted image placement; sibling occurrences sharing the underlying resource remain intact."
                )

            _apply_safe_placement_removal_and_insert(
                fitz_doc,
                request.selector.page_number,
                target=target,
                all_placements=placements,
                insert_fn=None,
            )

            _, after_placements = extract_page_images_from_fitz(
                fitz_doc, request.selector.page_number
            )
            if len(after_placements) >= before_count:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to cleanly remove the targeted image placement from the PDF.",
                )

            return self._finalize_and_persist(
                source_doc=source_doc,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="delete",
                affected_page=request.selector.page_number,
                target_image_id=target.image_id,
                expected_vis_rect=None,
                before_ids={p.image_id for p in placements},
                warnings=warnings,
                message="Image placement deleted successfully.",
                output_filename=request.output_filename,
            )


def parse_selector_json(selector_json: str) -> ImageTargetSelector:
    """Validate multipart JSON string for ImageTargetSelector safely."""
    try:
        parsed = json.loads(selector_json)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid selector JSON payload.",
        ) from exc
    if not isinstance(parsed, dict):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Selector JSON payload must be an object.",
        )
    return ImageTargetSelector.model_validate(parsed)
