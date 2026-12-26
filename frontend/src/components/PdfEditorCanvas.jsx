import { useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import {
  clientToNormalized,
  DEFAULT_FONT_FAMILY,
  getCssFontFamily,
  getOperationBounds,
  MAX_POINTS_PER_STROKE,
  moveOperation,
  normalizeBox,
  resizeOperation,
} from "../utils/editorGeometry";

function createOpId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function PdfEditorCanvas({
  pageMeta,
  previewUrl,
  isLoadingPreview,
  previewError,
  onRetryPreview,
  zoom = 1,
  activeTool,
  toolStyle,
  operations = [],
  selectedId,
  onSelectOperation,
  onAddOperation,
  onUpdateOperation,
  onUpdateOperationTransient,
}) {
  const stageRef = useRef(null);
  const [interaction, setInteraction] = useState(null);

  if (!pageMeta) {
    return null;
  }

  const w = pageMeta.width_pt;
  const h = pageMeta.height_pt;
  const baseWidth = Math.min(720, Math.max(420, w));
  const stageWidthPx = Math.round(baseWidth * zoom);

  function captureStagePointer(pointerId) {
    if (pointerId == null || !stageRef.current?.setPointerCapture) return;
    try {
      stageRef.current.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic/non-active pointer capture errors (e.g. jsdom tests)
    }
  }

  function releaseStagePointer(pointerId) {
    if (pointerId == null || !stageRef.current?.releasePointerCapture) return;
    try {
      if (
        typeof stageRef.current.hasPointerCapture !== "function" ||
        stageRef.current.hasPointerCapture(pointerId)
      ) {
        stageRef.current.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore cleanup errors if pointer was already released
    }
  }

  function isSupportedPrimaryPointer(event) {
    if (event.nativeEvent?.isTrusted && event.isPrimary === false) {
      return false;
    }
    if (
      event.pointerType === "mouse" &&
      typeof event.button === "number" &&
      event.button !== 0
    ) {
      return false;
    }
    return true;
  }

  function getNormalizedPoint(event) {
    if (!stageRef.current) return { x: 0, y: 0 };
    return clientToNormalized(
      event.clientX,
      event.clientY,
      stageRef.current.getBoundingClientRect()
    );
  }

  function handleStagePointerDown(event) {
    if (!isSupportedPrimaryPointer(event) || isLoadingPreview || !previewUrl) {
      return;
    }
    if (activeTool !== "select") {
      event.preventDefault();
    }
    const pt = getNormalizedPoint(event);
    const pointerId = event.pointerId ?? null;

    if (activeTool === "select") {
      onSelectOperation(null);
      return;
    }

    if (activeTool === "text") {
      onAddOperation({
        id: createOpId(),
        type: "text",
        page_number: pageMeta.page_number,
        x: pt.x,
        y: pt.y,
        text: toolStyle.text?.trim() || "Sample text",
        font_family: toolStyle.fontFamily || DEFAULT_FONT_FAMILY,
        font_size: toolStyle.fontSize,
        color: toolStyle.color,
        bold: Boolean(toolStyle.bold),
        italic: Boolean(toolStyle.italic),
        underline: Boolean(toolStyle.underline),
        align: toolStyle.align || "left",
        line_spacing: toolStyle.lineSpacing ?? 1.25,
        opacity: toolStyle.opacity,
      });
      return;
    }

    if (activeTool === "freehand") {
      captureStagePointer(pointerId);
      setInteraction({
        kind: "draw_freehand",
        pointerId,
        points: [pt],
      });
      return;
    }

    if (
      activeTool === "textbox" ||
      activeTool === "highlight" ||
      activeTool === "rect" ||
      activeTool === "circle" ||
      activeTool === "line"
    ) {
      captureStagePointer(pointerId);
      setInteraction({
        kind: "draw_shape",
        pointerId,
        tool: activeTool,
        start: pt,
        current: pt,
      });
    }
  }

  function handleOperationPointerDown(event, op) {
    if (activeTool !== "select" || !isSupportedPrimaryPointer(event)) return;
    event.stopPropagation();
    event.preventDefault();
    onSelectOperation(op.id);
    const pt = getNormalizedPoint(event);
    const pointerId = event.pointerId ?? null;
    captureStagePointer(pointerId);
    setInteraction({
      kind: "move",
      pointerId,
      opId: op.id,
      originOp: op,
      latestOp: op,
      start: pt,
    });
  }

  function handleResizePointerDown(event, op) {
    if (activeTool !== "select" || !isSupportedPrimaryPointer(event)) return;
    event.stopPropagation();
    event.preventDefault();
    const pt = getNormalizedPoint(event);
    const pointerId = event.pointerId ?? null;
    captureStagePointer(pointerId);
    setInteraction({
      kind: "resize",
      pointerId,
      opId: op.id,
      originOp: op,
      latestOp: op,
      start: pt,
    });
  }

  function handleStagePointerMove(event) {
    if (!interaction) return;
    if (
      interaction.pointerId != null &&
      event.pointerId != null &&
      event.pointerId !== interaction.pointerId
    ) {
      return;
    }
    event.preventDefault();
    const pt = getNormalizedPoint(event);

    if (interaction.kind === "draw_shape") {
      setInteraction((prev) => (prev ? { ...prev, current: pt } : null));
      return;
    }

    if (interaction.kind === "draw_freehand") {
      setInteraction((prev) => {
        if (!prev || prev.points.length >= MAX_POINTS_PER_STROKE) return prev;
        const last = prev.points[prev.points.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.002) {
          return prev;
        }
        return { ...prev, points: [...prev.points, pt] };
      });
      return;
    }

    if (interaction.kind === "move") {
      const dx = pt.x - interaction.start.x;
      const dy = pt.y - interaction.start.y;
      const moved = moveOperation(interaction.originOp, dx, dy);
      setInteraction((prev) => (prev ? { ...prev, latestOp: moved } : null));
      onUpdateOperationTransient?.(moved);
      return;
    }

    if (interaction.kind === "resize") {
      const dx = pt.x - interaction.start.x;
      const dy = pt.y - interaction.start.y;
      const resized = resizeOperation(interaction.originOp, dx, dy);
      setInteraction((prev) => (prev ? { ...prev, latestOp: resized } : null));
      onUpdateOperationTransient?.(resized);
    }
  }

  function handleStagePointerUp(event) {
    if (!interaction) return;
    if (
      interaction.pointerId != null &&
      event?.pointerId != null &&
      event.pointerId !== interaction.pointerId
    ) {
      return;
    }
    releaseStagePointer(interaction.pointerId ?? event?.pointerId);

    if (interaction.kind === "draw_shape") {
      const { tool, start, current } = interaction;
      const hasDragged =
        Math.abs(current.x - start.x) > 0.005 ||
        Math.abs(current.y - start.y) > 0.005;

      if (tool === "line") {
        const x2 = hasDragged ? current.x : Math.min(1, start.x + 0.15);
        const y2 = hasDragged ? current.y : start.y;
        if (Math.abs(x2 - start.x) > 0.001 || Math.abs(y2 - start.y) > 0.001) {
          onAddOperation({
            id: createOpId(),
            type: "line",
            page_number: pageMeta.page_number,
            x1: start.x,
            y1: start.y,
            x2,
            y2,
            color: toolStyle.color,
            stroke_width: toolStyle.strokeWidth,
            opacity: toolStyle.opacity,
          });
        }
      } else {
        const box = hasDragged
          ? normalizeBox(start, current)
          : normalizeBox(start, {
              x: Math.min(1, start.x + 0.22),
              y: Math.min(1, start.y + 0.08),
            });

        if (tool === "textbox") {
          onAddOperation({
            id: createOpId(),
            type: "textbox",
            page_number: pageMeta.page_number,
            ...box,
            text: toolStyle.text?.trim() || "Text box content",
            font_family: toolStyle.fontFamily || DEFAULT_FONT_FAMILY,
            font_size: toolStyle.fontSize,
            color: toolStyle.color,
            bold: Boolean(toolStyle.bold),
            italic: Boolean(toolStyle.italic),
            underline: Boolean(toolStyle.underline),
            fill_color: toolStyle.useFill ? toolStyle.fillColor : null,
            border_color: toolStyle.useBorder ? toolStyle.borderColor : null,
            border_width: toolStyle.useBorder ? toolStyle.borderWidth : 0,
            line_spacing: toolStyle.lineSpacing ?? 1.25,
            opacity: toolStyle.opacity,
            align: toolStyle.align || "left",
          });
        } else if (tool === "highlight") {
          onAddOperation({
            id: createOpId(),
            type: "highlight",
            page_number: pageMeta.page_number,
            ...box,
            color: toolStyle.highlightColor || "#fde047",
            opacity: toolStyle.opacity,
          });
        } else {
          onAddOperation({
            id: createOpId(),
            type: tool,
            page_number: pageMeta.page_number,
            ...box,
            color: toolStyle.color,
            fill_color: toolStyle.useFill ? toolStyle.fillColor : null,
            stroke_width: toolStyle.strokeWidth,
            opacity: toolStyle.opacity,
          });
        }
      }
    } else if (interaction.kind === "draw_freehand") {
      if (interaction.points.length >= 2) {
        onAddOperation({
          id: createOpId(),
          type: "freehand",
          page_number: pageMeta.page_number,
          points: interaction.points,
          color: toolStyle.color,
          stroke_width: toolStyle.strokeWidth,
          opacity: toolStyle.opacity,
        });
      }
    } else if (
      interaction.kind === "move" ||
      interaction.kind === "resize"
    ) {
      if (interaction.latestOp !== interaction.originOp) {
        onUpdateOperation(interaction.originOp, interaction.latestOp);
      }
    }

    setInteraction(null);
  }

  function handleStagePointerCancel(event) {
    if (!interaction) return;
    if (
      interaction.pointerId != null &&
      event?.pointerId != null &&
      event.pointerId !== interaction.pointerId
    ) {
      return;
    }
    releaseStagePointer(interaction.pointerId ?? event?.pointerId);
    if (interaction.kind === "move" || interaction.kind === "resize") {
      onUpdateOperationTransient?.(interaction.originOp);
    }
    setInteraction(null);
  }

  function renderDraftPreview() {
    if (!interaction) return null;

    if (interaction.kind === "draw_freehand" && interaction.points.length >= 2) {
      const pts = interaction.points
        .map((p) => `${p.x * w},${p.y * h}`)
        .join(" ");
      return (
        <polyline
          points={pts}
          fill="none"
          stroke={toolStyle.color}
          strokeWidth={toolStyle.strokeWidth}
          strokeOpacity={toolStyle.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }

    if (interaction.kind === "draw_shape") {
      const { tool, start, current } = interaction;
      if (tool === "line") {
        return (
          <line
            x1={start.x * w}
            y1={start.y * h}
            x2={current.x * w}
            y2={current.y * h}
            stroke={toolStyle.color}
            strokeWidth={toolStyle.strokeWidth}
            strokeOpacity={toolStyle.opacity}
            strokeDasharray="4 3"
          />
        );
      }
      const box = normalizeBox(start, current, 0.005);
      if (tool === "circle") {
        return (
          <ellipse
            cx={(box.x + box.width / 2) * w}
            cy={(box.y + box.height / 2) * h}
            rx={(box.width * w) / 2}
            ry={(box.height * h) / 2}
            fill={toolStyle.useFill ? toolStyle.fillColor : "none"}
            fillOpacity={toolStyle.useFill ? toolStyle.opacity : 0}
            stroke={toolStyle.color}
            strokeWidth={toolStyle.strokeWidth}
            strokeDasharray="4 3"
          />
        );
      }
      return (
        <rect
          x={box.x * w}
          y={box.y * h}
          width={box.width * w}
          height={box.height * h}
          fill={
            tool === "highlight"
              ? toolStyle.highlightColor || "#fde047"
              : toolStyle.useFill
                ? toolStyle.fillColor
                : "none"
          }
          fillOpacity={tool === "highlight" || toolStyle.useFill ? toolStyle.opacity : 0}
          stroke={tool === "highlight" ? "#eab308" : toolStyle.color}
          strokeWidth={tool === "highlight" ? 1 : toolStyle.strokeWidth}
          strokeDasharray="4 3"
        />
      );
    }
    return null;
  }

  function renderOperation(op) {
    const isSelected = op.id === selectedId && activeTool === "select";
    const bounds = getOperationBounds(op);
    const cursorClass =
      activeTool === "select" ? "cursor-move" : "pointer-events-none";
    const canResize =
      op.type === "textbox" ||
      op.type === "highlight" ||
      op.type === "rect" ||
      op.type === "circle" ||
      op.type === "line";

    return (
      <g
        key={op.id}
        data-testid={`overlay-${op.type}`}
        className={cursorClass}
        onPointerDown={(e) => handleOperationPointerDown(e, op)}
      >
        {op.type === "text" && (
          <text
            x={op.x * w}
            y={Math.min(h - 2, op.y * h + op.font_size * 0.88)}
            fill={op.color}
            fillOpacity={op.opacity}
            fontSize={op.font_size}
            fontFamily={getCssFontFamily(op.font_family)}
            fontWeight={op.bold ? "700" : "400"}
            fontStyle={op.italic ? "italic" : "normal"}
            textDecoration={op.underline ? "underline" : "none"}
            textAnchor={
              op.align === "center"
                ? "middle"
                : op.align === "right"
                  ? "end"
                  : "start"
            }
          >
            {(op.text || "").split("\n").map((line, lineIdx) => (
              <tspan
                key={lineIdx}
                x={op.x * w}
                dy={lineIdx === 0 ? 0 : op.font_size * (op.line_spacing || 1.25)}
              >
                {line || " "}
              </tspan>
            ))}
          </text>
        )}

        {op.type === "textbox" && (
          <g>
            <rect
              x={op.x * w}
              y={op.y * h}
              width={op.width * w}
              height={op.height * h}
              fill={op.fill_color || "transparent"}
              fillOpacity={op.fill_color ? op.opacity : 0}
              stroke={op.border_color && op.border_width > 0 ? op.border_color : "none"}
              strokeWidth={op.border_width || 0}
              strokeOpacity={op.opacity}
            />
            <foreignObject
              x={op.x * w}
              y={op.y * h}
              width={Math.max(4, op.width * w)}
              height={Math.max(4, op.height * h)}
            >
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  fontSize: `${op.font_size}px`,
                  lineHeight: op.line_spacing || 1.25,
                  color: op.color,
                  opacity: op.opacity,
                  textAlign: op.align || "left",
                  fontFamily: getCssFontFamily(op.font_family),
                  fontWeight: op.bold ? 700 : 400,
                  fontStyle: op.italic ? "italic" : "normal",
                  textDecoration: op.underline ? "underline" : "none",
                  whiteSpace: "pre-wrap",
                  overflow: "hidden",
                  wordBreak: "break-word",
                  padding: "2px 4px",
                }}
              >
                {op.text}
              </div>
            </foreignObject>
          </g>
        )}

        {op.type === "highlight" && (
          <rect
            x={op.x * w}
            y={op.y * h}
            width={op.width * w}
            height={op.height * h}
            fill={op.color}
            fillOpacity={op.opacity}
          />
        )}

        {op.type === "rect" && (
          <rect
            x={op.x * w}
            y={op.y * h}
            width={op.width * w}
            height={op.height * h}
            fill={op.fill_color || "none"}
            fillOpacity={op.fill_color ? op.opacity : 0}
            stroke={op.color}
            strokeWidth={op.stroke_width}
            strokeOpacity={op.opacity}
          />
        )}

        {op.type === "circle" && (
          <ellipse
            cx={(op.x + op.width / 2) * w}
            cy={(op.y + op.height / 2) * h}
            rx={(op.width * w) / 2}
            ry={(op.height * h) / 2}
            fill={op.fill_color || "none"}
            fillOpacity={op.fill_color ? op.opacity : 0}
            stroke={op.color}
            strokeWidth={op.stroke_width}
            strokeOpacity={op.opacity}
          />
        )}

        {op.type === "line" && (
          <line
            x1={op.x1 * w}
            y1={op.y1 * h}
            x2={op.x2 * w}
            y2={op.y2 * h}
            stroke={op.color}
            strokeWidth={op.stroke_width}
            strokeOpacity={op.opacity}
            strokeLinecap="round"
          />
        )}

        {op.type === "freehand" && (
          <polyline
            points={op.points.map((p) => `${p.x * w},${p.y * h}`).join(" ")}
            fill="none"
            stroke={op.color}
            strokeWidth={op.stroke_width}
            strokeOpacity={op.opacity}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {isSelected && (
          <g>
            <rect
              data-testid="selection-outline"
              x={bounds.x * w}
              y={bounds.y * h}
              width={bounds.width * w}
              height={bounds.height * h}
              fill="none"
              stroke="#2563eb"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            {canResize && (
              <rect
                data-testid="resize-handle"
                x={
                  (op.type === "line" ? op.x2 : bounds.x + bounds.width) * w - 5
                }
                y={
                  (op.type === "line" ? op.y2 : bounds.y + bounds.height) * h - 5
                }
                width={10}
                height={10}
                rx={2}
                fill="#2563eb"
                stroke="#ffffff"
                strokeWidth={1.5}
                className="cursor-nwse-resize"
                onPointerDown={(e) => handleResizePointerDown(e, op)}
              />
            )}
          </g>
        )}
      </g>
    );
  }

  return (
    <div className="flex flex-1 items-start justify-center overflow-auto rounded-2xl border border-slate-200 bg-slate-100/80 p-4 sm:p-6">
      <div
        ref={stageRef}
        data-testid="pdf-editor-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerCancel}
        style={{
          width: `${stageWidthPx}px`,
          aspectRatio: `${w} / ${h}`,
          touchAction:
            activeTool === "select" && !interaction ? "pan-x pan-y" : "none",
        }}
        className={`relative shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-white shadow-md select-none ${
          activeTool === "select" ? "cursor-default" : "cursor-crosshair"
        }`}
      >
        {isLoadingPreview ? (
          <div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2
              className="h-6 w-6 animate-spin text-blue-600"
              aria-hidden="true"
            />
            <span>Rendering PDF page {pageMeta.page_number}...</span>
          </div>
        ) : previewError ? (
          <div
            role="alert"
            className="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-6 text-center text-sm text-rose-700"
          >
            <AlertCircle className="h-7 w-7 text-rose-600" aria-hidden="true" />
            <p>{previewError}</p>
            {onRetryPreview && (
              <button
                type="button"
                onClick={onRetryPreview}
                className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                Retry Preview
              </button>
            )}
          </div>
        ) : (
          <>
            {previewUrl && (
              <img
                src={previewUrl}
                alt={`PDF Page ${pageMeta.page_number} preview`}
                draggable={false}
                className="pointer-events-none block h-full w-full select-none"
              />
            )}
            <svg
              data-testid="pdf-editor-overlay"
              viewBox={`0 0 ${w} ${h}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full"
            >
              {operations.map(renderOperation)}
              {renderDraftPreview()}
            </svg>
          </>
        )}
      </div>
    </div>
  );
}
