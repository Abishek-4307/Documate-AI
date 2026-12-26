/**
 * Pure geometry and boundary-clamping helpers for Advanced PDF Editor Step 4 (Image Editing).
 * All normalized coordinates operate in [0.0, 1.0] visual top-down page coordinates matching
 * backend ImagePlacementSummary.bbox and PdfJsPageRenderer's scaled stage box.
 */

export const MIN_IMAGE_NORM_SIZE = 0.015;
export const MAX_IMAGE_CLIENT_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
export const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);

export function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function roundNorm(value) {
  return Number(clamp01(value).toFixed(5));
}

/**
 * Validate a browser File selected for image upload / replacement.
 */
export function validateImageUploadFile(file) {
  if (!file) {
    return "Please select a PNG, JPEG, or WebP image file.";
  }
  const name = (file.name || "").toLowerCase();
  const hasValidExt = ACCEPTED_IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
  const hasValidMime = !file.type || ACCEPTED_IMAGE_MIME_TYPES.has(file.type.toLowerCase());
  if (!hasValidExt && !file.type?.startsWith("image/")) {
    return "Unsupported image format. Please choose a PNG, JPG/JPEG, or WebP image.";
  }
  if (!hasValidExt || !hasValidMime) {
    return "Only PNG, JPG/JPEG, and WebP images are supported.";
  }
  if (typeof file.size === "number" && file.size === 0) {
    return "Selected image file is empty.";
  }
  if (typeof file.size === "number" && file.size > MAX_IMAGE_CLIENT_BYTES) {
    return "Image exceeds the 10 MB upload limit.";
  }
  return "";
}

/**
 * Compute clamped normalized (x, y) while keeping the image box inside [0, 1] x [0, 1].
 */
export function computeMovedImageBox(bbox, deltaXNorm, deltaYNorm) {
  if (!bbox) return null;
  const w = Math.min(1, Math.max(MIN_IMAGE_NORM_SIZE, bbox.width));
  const h = Math.min(1, Math.max(MIN_IMAGE_NORM_SIZE, bbox.height));
  const nextX = Math.max(0, Math.min(1 - w, bbox.x + deltaXNorm));
  const nextY = Math.max(0, Math.min(1 - h, bbox.y + deltaYNorm));
  return {
    x: roundNorm(nextX),
    y: roundNorm(nextY),
    width: roundNorm(w),
    height: roundNorm(h),
  };
}

/**
 * Compute a resized image bounding box from dragging a handle ("nw" | "ne" | "sw" | "se").
 * When keepAspectRatio is true, locks normalized visual W/H proportions relative to the page aspect ratio
 * (equivalently visual box ratio `origWidth / origHeight`).
 */
export function computeResizedImageBox(
  origBox,
  handle,
  deltaXNorm,
  deltaYNorm,
  { keepAspectRatio = true } = {}
) {
  if (!origBox) return null;
  const minW = Math.min(MIN_IMAGE_NORM_SIZE, origBox.width);
  const minH = Math.min(MIN_IMAGE_NORM_SIZE, origBox.height);
  const origRight = origBox.x + origBox.width;
  const origBottom = origBox.y + origBox.height;

  let left = origBox.x;
  let top = origBox.y;
  let right = origRight;
  let bottom = origBottom;

  if (handle.includes("w")) {
    left = Math.max(0, Math.min(origRight - minW, origBox.x + deltaXNorm));
  }
  if (handle.includes("e")) {
    right = Math.min(1, Math.max(origBox.x + minW, origRight + deltaXNorm));
  }
  if (handle.includes("n")) {
    top = Math.max(0, Math.min(origBottom - minH, origBox.y + deltaYNorm));
  }
  if (handle.includes("s")) {
    bottom = Math.min(1, Math.max(origBox.y + minH, origBottom + deltaYNorm));
  }

  let width = right - left;
  let height = bottom - top;

  if (keepAspectRatio && origBox.height > 1e-6 && origBox.width > 1e-6) {
    const normRatio = origBox.width / origBox.height;
    const dominantX =
      Math.abs(deltaXNorm) / Math.max(origBox.width, 0.01) >=
      Math.abs(deltaYNorm) / Math.max(origBox.height, 0.01);

    if (dominantX) {
      height = width / normRatio;
    } else {
      width = height * normRatio;
    }

    // Clamp to anchor edge and page borders while preserving normRatio
    const maxW = handle.includes("w") ? origRight : 1 - left;
    const maxH = handle.includes("n") ? origBottom : 1 - top;
    if (width > maxW) {
      width = maxW;
      height = width / normRatio;
    }
    if (height > maxH) {
      height = maxH;
      width = height * normRatio;
    }
    width = Math.max(minW, width);
    height = Math.max(minH, height);

    if (handle.includes("w")) {
      left = origRight - width;
    }
    if (handle.includes("n")) {
      top = origBottom - height;
    }
  }

  return {
    x: roundNorm(left),
    y: roundNorm(top),
    width: roundNorm(width),
    height: roundNorm(height),
  };
}

/**
 * Clamp a normalized crop box [0, 1] x [0, 1] relative to the image itself.
 */
export function clampCropBox(cropBox) {
  const x = clamp01(Number(cropBox?.x ?? 0));
  const y = clamp01(Number(cropBox?.y ?? 0));
  const maxW = Math.max(0.05, 1 - x);
  const maxH = Math.max(0.05, 1 - y);
  const width = Math.max(0.05, Math.min(maxW, Number(cropBox?.width ?? 1)));
  const height = Math.max(0.05, Math.min(maxH, Number(cropBox?.height ?? 1)));
  return {
    x: roundNorm(x),
    y: roundNorm(y),
    width: roundNorm(width),
    height: roundNorm(height),
  };
}

/**
 * Convert a client pointer coordinate inside `stageElement` into normalized [0, 1] page coordinates.
 * Works accurately across any CSS / PDF.js zoom factor because getBoundingClientRect scales with stage.
 */
export function clientPointToPageNormalized(clientX, clientY, stageElement) {
  if (!stageElement || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return null;
  }
  const rect = stageElement.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: roundNorm((clientX - rect.left) / rect.width),
    y: roundNorm((clientY - rect.top) / rect.height),
  };
}

/**
 * Find the topmost/tightest extracted image placement containing normalized point (px, py).
 */
export function findImagePlacementAtPoint(placements, normPoint) {
  if (!Array.isArray(placements) || !normPoint) return null;
  const tol = 0.005;
  const hits = placements.filter((pl) => {
    const b = pl?.bbox;
    if (!b) return false;
    return (
      normPoint.x >= b.x - tol &&
      normPoint.x <= b.x + b.width + tol &&
      normPoint.y >= b.y - tol &&
      normPoint.y <= b.y + b.height + tol
    );
  });
  if (hits.length === 0) return null;
  if (hits.length === 1) return hits[0];
  // Prefer smallest area when nested or overlapping so smaller foreground logos remain selectable
  return [...hits].sort(
    (a, b) => a.bbox.width * a.bbox.height - b.bbox.width * b.bbox.height
  )[0];
}
