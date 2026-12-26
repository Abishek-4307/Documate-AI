/**
 * Normalized [0.0, 1.0] coordinate geometry helpers for the interactive PDF editor.
 */

export const MAX_OPERATIONS = 500;
export const MAX_POINTS_PER_STROKE = 2000;

export const DEFAULT_FONT_FAMILY = "liberation_sans";

export const FONT_FAMILY_OPTIONS = [
  {
    family_id: "liberation_sans",
    display_name: "Liberation Sans",
    css_stack: '"Liberation Sans", Arial, Helvetica, sans-serif',
  },
  {
    family_id: "liberation_serif",
    display_name: "Liberation Serif",
    css_stack: '"Liberation Serif", "Times New Roman", Times, serif',
  },
  {
    family_id: "liberation_mono",
    display_name: "Liberation Mono",
    css_stack: '"Liberation Mono", "Courier New", Courier, monospace',
  },
  {
    family_id: "noto_sans",
    display_name: "Noto Sans",
    css_stack: '"Noto Sans", "Liberation Sans", Arial, sans-serif',
  },
];

export function getCssFontFamily(familyId) {
  const match = FONT_FAMILY_OPTIONS.find((item) => item.family_id === familyId);
  return match ? match.css_stack : FONT_FAMILY_OPTIONS[0].css_stack;
}

export function clampUnit(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Number(value.toFixed(5))));
}

/**
 * Convert viewport client pointer coordinates to normalized [0.0, 1.0] page coordinates.
 */
export function clientToNormalized(clientX, clientY, stageRect) {
  if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: clampUnit((clientX - stageRect.left) / stageRect.width),
    y: clampUnit((clientY - stageRect.top) / stageRect.height),
  };
}

/**
 * Construct a normalized bounding box from two drag points, enforcing positive size inside [0, 1].
 */
export function normalizeBox(startPt, endPt, minSize = 0.015) {
  const rawX = Math.min(startPt.x, endPt.x);
  const rawY = Math.min(startPt.y, endPt.y);
  const rawW = Math.max(minSize, Math.abs(endPt.x - startPt.x));
  const rawH = Math.max(minSize, Math.abs(endPt.y - startPt.y));

  const x = clampUnit(Math.min(rawX, 1 - minSize));
  const y = clampUnit(Math.min(rawY, 1 - minSize));
  const width = clampUnit(Math.min(rawW, 1 - x));
  const height = clampUnit(Math.min(rawH, 1 - y));

  return { x, y, width, height };
}

/**
 * Translate any overlay operation by (dx, dy) while keeping all coordinates inside [0.0, 1.0].
 */
export function moveOperation(op, dx, dy) {
  if (op.type === "text") {
    return {
      ...op,
      x: clampUnit(Math.min(0.96, Math.max(0, op.x + dx))),
      y: clampUnit(Math.min(0.96, Math.max(0, op.y + dy))),
    };
  }

  if (
    op.type === "textbox" ||
    op.type === "highlight" ||
    op.type === "rect" ||
    op.type === "circle"
  ) {
    const nextX = clampUnit(Math.min(1 - op.width, Math.max(0, op.x + dx)));
    const nextY = clampUnit(Math.min(1 - op.height, Math.max(0, op.y + dy)));
    return { ...op, x: nextX, y: nextY };
  }

  if (op.type === "line") {
    const minX = Math.min(op.x1, op.x2);
    const maxX = Math.max(op.x1, op.x2);
    const minY = Math.min(op.y1, op.y2);
    const maxY = Math.max(op.y1, op.y2);
    const clampedDx = Math.min(1 - maxX, Math.max(-minX, dx));
    const clampedDy = Math.min(1 - maxY, Math.max(-minY, dy));
    return {
      ...op,
      x1: clampUnit(op.x1 + clampedDx),
      y1: clampUnit(op.y1 + clampedDy),
      x2: clampUnit(op.x2 + clampedDx),
      y2: clampUnit(op.y2 + clampedDy),
    };
  }

  if (op.type === "freehand") {
    const xs = op.points.map((p) => p.x);
    const ys = op.points.map((p) => p.y);
    const clampedDx = Math.min(1 - Math.max(...xs), Math.max(-Math.min(...xs), dx));
    const clampedDy = Math.min(1 - Math.max(...ys), Math.max(-Math.min(...ys), dy));
    return {
      ...op,
      points: op.points.map((p) => ({
        x: clampUnit(p.x + clampedDx),
        y: clampUnit(p.y + clampedDy),
      })),
    };
  }

  return op;
}

/**
 * Resize a box operation from its bottom-right handle or a line's second endpoint.
 */
export function resizeOperation(op, dx, dy, minSize = 0.02) {
  if (
    op.type === "textbox" ||
    op.type === "highlight" ||
    op.type === "rect" ||
    op.type === "circle"
  ) {
    const nextWidth = clampUnit(
      Math.min(1 - op.x, Math.max(minSize, op.width + dx))
    );
    const nextHeight = clampUnit(
      Math.min(1 - op.y, Math.max(minSize, op.height + dy))
    );
    return { ...op, width: nextWidth, height: nextHeight };
  }

  if (op.type === "line") {
    const candidateX2 = clampUnit(op.x2 + dx);
    const candidateY2 = clampUnit(op.y2 + dy);
    if (
      Math.abs(candidateX2 - op.x1) < 0.005 &&
      Math.abs(candidateY2 - op.y1) < 0.005
    ) {
      return op;
    }
    return { ...op, x2: candidateX2, y2: candidateY2 };
  }

  return op;
}

/**
 * Return the visual bounding box { x, y, width, height } in normalized [0, 1] space.
 */
export function getOperationBounds(op) {
  if (op.type === "text") {
    const approxWidth = Math.min(
      1 - op.x,
      Math.max(0.08, (op.text?.length || 4) * 0.012)
    );
    return { x: op.x, y: op.y, width: approxWidth, height: 0.045 };
  }
  if (
    op.type === "textbox" ||
    op.type === "highlight" ||
    op.type === "rect" ||
    op.type === "circle"
  ) {
    return { x: op.x, y: op.y, width: op.width, height: op.height };
  }
  if (op.type === "line") {
    const x = Math.min(op.x1, op.x2);
    const y = Math.min(op.y1, op.y2);
    return {
      x,
      y,
      width: Math.max(0.02, Math.abs(op.x2 - op.x1)),
      height: Math.max(0.02, Math.abs(op.y2 - op.y1)),
    };
  }
  if (op.type === "freehand" && op.points?.length) {
    const xs = op.points.map((p) => p.x);
    const ys = op.points.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return {
      x,
      y,
      width: Math.max(0.02, Math.max(...xs) - x),
      height: Math.max(0.02, Math.max(...ys) - y),
    };
  }
  return { x: 0, y: 0, width: 0, height: 0 };
}

/**
 * Convert UI operations (with local ids) into exact strict backend ApplyEditsRequest payload.
 */
export function buildApplyEditsPayload(documentId, operations, outputFilename) {
  const cleanOps = operations.map((op) => {
    if (op.type === "text") {
      return {
        type: "text",
        page_number: op.page_number,
        x: op.x,
        y: op.y,
        text: op.text,
        font_family: op.font_family || DEFAULT_FONT_FAMILY,
        font_size: op.font_size,
        color: op.color,
        bold: Boolean(op.bold),
        italic: Boolean(op.italic),
        underline: Boolean(op.underline),
        align: op.align || "left",
        line_spacing: op.line_spacing ?? 1.25,
        opacity: op.opacity,
      };
    }
    if (op.type === "textbox") {
      return {
        type: "textbox",
        page_number: op.page_number,
        x: op.x,
        y: op.y,
        width: op.width,
        height: op.height,
        text: op.text,
        font_family: op.font_family || DEFAULT_FONT_FAMILY,
        font_size: op.font_size,
        color: op.color,
        bold: Boolean(op.bold),
        italic: Boolean(op.italic),
        underline: Boolean(op.underline),
        fill_color: op.fill_color || null,
        border_color: op.border_color || null,
        border_width: op.border_width ?? 1,
        line_spacing: op.line_spacing ?? 1.25,
        opacity: op.opacity,
        align: op.align || "left",
      };
    }
    if (op.type === "highlight") {
      return {
        type: "highlight",
        page_number: op.page_number,
        x: op.x,
        y: op.y,
        width: op.width,
        height: op.height,
        color: op.color,
        opacity: op.opacity,
      };
    }
    if (op.type === "rect" || op.type === "circle") {
      return {
        type: op.type,
        page_number: op.page_number,
        x: op.x,
        y: op.y,
        width: op.width,
        height: op.height,
        color: op.color,
        fill_color: op.fill_color || null,
        stroke_width: op.stroke_width,
        opacity: op.opacity,
      };
    }
    if (op.type === "line") {
      return {
        type: "line",
        page_number: op.page_number,
        x1: op.x1,
        y1: op.y1,
        x2: op.x2,
        y2: op.y2,
        color: op.color,
        stroke_width: op.stroke_width,
        opacity: op.opacity,
      };
    }
    return {
      type: "freehand",
      page_number: op.page_number,
      points: op.points.map((pt) => ({ x: pt.x, y: pt.y })),
      color: op.color,
      stroke_width: op.stroke_width,
      opacity: op.opacity,
    };
  });

  return {
    document_id: documentId,
    output_filename: outputFilename?.trim() || null,
    operations: cleanOps,
  };
}
