import { clampUnit } from "./editorGeometry";

/**
 * Flatten structured blocks -> lines -> spans returned by GET /editing/documents/:id/pages/:p/text.
 */
export function flattenExtractedSpans(pageTextPayload) {
  if (!pageTextPayload?.blocks) return [];
  const spans = [];
  for (const block of pageTextPayload.blocks) {
    for (const line of block.lines || []) {
      for (const span of line.spans || []) {
        spans.push({
          ...span,
          line_id: line.line_id,
          line_text: line.text,
          block_id: block.block_id,
        });
      }
    }
  }
  return spans;
}

/**
 * Convert one or more DOM ClientRects inside stageRect into normalized [0, 1] bounding boxes.
 */
export function clientRectsToNormalizedBoxes(clientRects, stageRect) {
  if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0 || !clientRects) {
    return [];
  }
  const boxes = [];
  for (const rect of clientRects) {
    if (!rect || rect.width <= 0.5 || rect.height <= 0.5) continue;
    const rawX0 = clampUnit((rect.left - stageRect.left) / stageRect.width);
    const rawY0 = clampUnit((rect.top - stageRect.top) / stageRect.height);
    const rawX1 = clampUnit((rect.right - stageRect.left) / stageRect.width);
    const rawY1 = clampUnit((rect.bottom - stageRect.top) / stageRect.height);
    const width = clampUnit(rawX1 - rawX0);
    const height = clampUnit(rawY1 - rawY0);
    if (width >= 0.001 && height >= 0.001) {
      boxes.push({ x: rawX0, y: rawY0, width, height });
    }
  }
  return boxes;
}

/**
 * Compute union bounding box across normalized { x, y, width, height } rectangles.
 */
export function unionNormalizedBoxes(boxes) {
  if (!boxes || boxes.length === 0) return null;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const box of boxes) {
    if (!box) continue;
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  const x = clampUnit(minX);
  const y = clampUnit(minY);
  const width = clampUnit(Math.min(1 - x, Math.max(0.002, maxX - x)));
  const height = clampUnit(Math.min(1 - y, Math.max(0.002, maxY - y)));
  return { x, y, width, height };
}

function rectIntersectionArea(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

/**
 * Find the backend span enclosing or nearest-matching a single normalized click point.
 */
export function findSpanAtNormalizedPoint(point, extractedSpans) {
  if (!point || !Array.isArray(extractedSpans) || extractedSpans.length === 0) {
    return null;
  }
  const pad = 0.006;
  const direct = extractedSpans.filter((sp) => {
    if (!sp?.text?.trim() || !sp.bbox) return false;
    return (
      point.x >= sp.bbox.x - pad &&
      point.x <= sp.bbox.x + sp.bbox.width + pad &&
      point.y >= sp.bbox.y - pad &&
      point.y <= sp.bbox.y + sp.bbox.height + pad
    );
  });
  if (direct.length === 0) return null;
  if (direct.length === 1) return direct[0];

  // Pick span whose center is closest to the clicked point
  let best = direct[0];
  let bestDist = Infinity;
  for (const sp of direct) {
    const cx = sp.bbox.x + sp.bbox.width / 2;
    const cy = sp.bbox.y + sp.bbox.height / 2;
    const d = (point.x - cx) ** 2 + (point.y - cy) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = sp;
    }
  }
  return best;
}

/**
 * Map DOM PDF.js selection client rects strictly by geometric intersection to backend text spans.
 * Never picks an arbitrary span solely by text string equality.
 */
export function mapDomSelectionToBackendTarget({
  clientRects,
  stageRect,
  extractedSpans,
  selectedText = "",
  pageNumber = 1,
}) {
  const normBoxes = clientRectsToNormalizedBoxes(clientRects, stageRect);
  if (normBoxes.length === 0) {
    return {
      error: "No valid geometric selection area could be determined on this page.",
    };
  }

  const matched = [];
  const seenIds = new Set();

  for (const span of extractedSpans || []) {
    if (!span?.text?.trim() || !span.bbox) continue;
    const spanArea = Math.max(1e-7, span.bbox.width * span.bbox.height);
    const sCx = span.bbox.x + span.bbox.width / 2;
    const sCy = span.bbox.y + span.bbox.height / 2;

    const hits = normBoxes.some((box) => {
      const inter = rectIntersectionArea(span.bbox, box);
      const boxArea = Math.max(1e-7, box.width * box.height);
      const centerInBox =
        sCx >= box.x &&
        sCx <= box.x + box.width &&
        sCy >= box.y &&
        sCy <= box.y + box.height;
      return centerInBox || inter / spanArea >= 0.25 || inter / boxArea >= 0.35;
    });

    if (hits && !seenIds.has(span.span_id)) {
      seenIds.add(span.span_id);
      matched.push(span);
    }
  }

  if (matched.length === 0) {
    return {
      error:
        "Selected text could not be mapped unambiguously to extractable backend PDF spans.",
    };
  }

  matched.sort((a, b) => {
    if (a.block_index !== b.block_index) return a.block_index - b.block_index;
    if (a.line_index !== b.line_index) return a.line_index - b.line_index;
    return a.span_index - b.span_index;
  });

  const unionBox = unionNormalizedBoxes(normBoxes);
  const cleanedSelected = (selectedText || "").trim();

  const selector = {
    page_number: pageNumber,
    selection_box: unionBox,
  };

  if (matched.length === 1) {
    selector.span_id = matched[0].span_id;
    // Pass selected_text when user dragged a narrower word/substring inside one span
    if (cleanedSelected && cleanedSelected !== matched[0].text.trim()) {
      selector.selected_text = cleanedSelected;
    } else {
      selector.expected_original_text = matched[0].text;
    }
  } else {
    selector.span_ids = matched.map((m) => m.span_id);
    if (cleanedSelected) {
      selector.selected_text = cleanedSelected;
    }
  }

  return {
    selector,
    matchedSpans: matched,
    selectionBox: unionBox,
    selectedText: cleanedSelected || matched.map((m) => m.text).join(" "),
    error: null,
  };
}

/**
 * Initialize editable formatting state from backend ResolvedTextTargetResponse metadata.
 */
export function buildInitialFormattingFromTarget(resolvedTarget) {
  const style = resolvedTarget?.detected_style || {};
  const dir = resolvedTarget?.direction === "rtl" ? "rtl" : "auto";
  return {
    font_family: style.font_family_resolved || "liberation_sans",
    font_size: Math.min(144, Math.max(6, Number(style.font_size_pt) || 12)),
    color: style.color || "#0f172a",
    bold: Boolean(style.bold),
    italic: Boolean(style.italic),
    underline: false,
    align: dir === "rtl" ? "right" : "left",
    line_spacing: 1.25,
    text_direction: dir,
  };
}

/**
 * Compute style_overrides containing ONLY fields explicitly changed from initial extracted metadata.
 */
export function buildStyleOverrides(currentFormatting, initialFormatting) {
  if (!currentFormatting || !initialFormatting) return null;
  const overrides = {};
  const fields = [
    "font_family",
    "font_size",
    "color",
    "bold",
    "italic",
    "underline",
    "align",
    "line_spacing",
    "text_direction",
  ];
  for (const key of fields) {
    if (currentFormatting[key] !== initialFormatting[key]) {
      overrides[key] = currentFormatting[key];
    }
  }
  return Object.keys(overrides).length > 0 ? overrides : null;
}

/**
 * Construct exact Step 2 POST /api/v1/editing/documents/{id}/text/replace payload.
 */
export function buildReplaceTextRequestPayload({
  resolvedTarget,
  replacementText,
  formatting,
  initialFormatting,
  outputFilename,
  allowMarginExpansion = true,
}) {
  const matchedIds = resolvedTarget?.matched_span_ids || [];
  const target = {
    page_number: resolvedTarget.page_number,
    selection_box: resolvedTarget.bbox,
    expected_original_text: resolvedTarget.resolved_text,
  };
  if (matchedIds.length === 1) {
    target.span_id = matchedIds[0];
    target.selected_text = resolvedTarget.resolved_text;
  } else if (matchedIds.length > 1) {
    target.span_ids = matchedIds;
  }

  const overrides = buildStyleOverrides(formatting, initialFormatting);

  return {
    output_filename: outputFilename?.trim() || null,
    replacements: [
      {
        target,
        replacement_text: replacementText,
        style_overrides: overrides,
        allow_font_fallback: true,
        allow_margin_expansion: Boolean(allowMarginExpansion),
      },
    ],
  };
}
