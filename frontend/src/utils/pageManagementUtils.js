/**
 * Pure helper utilities for Step 5 PDF Page Management (reordering, windowing thumbnails, formatting).
 */

export const STANDARD_PAGE_SIZE_PRESETS = [
  { id: "match_target", label: "Match Current Page" },
  { id: "A4", label: "A4 (595 × 842 pt)" },
  { id: "A3", label: "A3 (842 × 1191 pt)" },
  { id: "A5", label: "A5 (420 × 595 pt)" },
  { id: "Letter", label: "Letter (612 × 792 pt)" },
  { id: "Legal", label: "Legal (612 × 1008 pt)" },
  { id: "custom", label: "Custom Dimensions" },
];

export const PAGE_THUMB_BATCH_SIZE = 16;

/**
 * Move a page entry inside an ordered page list cleanly without duplicates or dropped items.
 */
export function reorderPageArray(order, fromIndex, toIndex) {
  if (!Array.isArray(order) || order.length === 0) return [];
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= order.length ||
    toIndex >= order.length ||
    fromIndex === toIndex
  ) {
    return [...order];
  }
  const next = [...order];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Determine whether a draft page order differs from sequential [1, 2, ..., totalPages].
 */
export function isOrderModified(order, totalPages) {
  if (!Array.isArray(order) || order.length !== totalPages) return false;
  for (let i = 0; i < totalPages; i += 1) {
    if (order[i] !== i + 1) return true;
  }
  return false;
}

/**
 * Check whether an order array is a valid complete permutation of 1..totalPages.
 */
export function isValidCompletePermutation(order, totalPages) {
  if (!Array.isArray(order) || order.length !== totalPages || totalPages < 1) {
    return false;
  }
  const seen = new Set();
  for (const p of order) {
    if (!Number.isInteger(p) || p < 1 || p > totalPages || seen.has(p)) {
      return false;
    }
    seen.add(p);
  }
  return seen.size === totalPages;
}

/**
 * Format compact metadata caption for a page thumbnail card.
 */
export function formatPageDimensions(pageInfo) {
  if (!pageInfo) return "";
  const w = Math.round(pageInfo.width_pt || 0);
  const h = Math.round(pageInfo.height_pt || 0);
  const orient = pageInfo.orientation
    ? pageInfo.orientation.charAt(0).toUpperCase() + pageInfo.orientation.slice(1)
    : "";
  return `${pageInfo.standard_size || "Page"} · ${w}×${h}pt${
    orient ? ` · ${orient}` : ""
  }`;
}
