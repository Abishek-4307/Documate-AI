import * as pdfjsLib from "pdfjs-dist";
import workerSrcUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

let workerConfigured = false;

export class PdfRenderError extends Error {
  constructor(message, code = "PDF_RENDER_ERROR") {
    super(message);
    this.name = "PdfRenderError";
    this.code = code;
  }
}

/**
 * Configure PDF.js worker once for browser builds without duplicating workers.
 */
export function ensurePdfJsWorker() {
  if (workerConfigured) return;
  if (pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrcUrl;
  }
  workerConfigured = true;
}

function hasPdfHeader(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // "%PDF-"
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function normalizeBytes(data) {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  throw new PdfRenderError("Invalid PDF data source.", "INVALID_PDF_SOURCE");
}

function mapPdfJsError(err) {
  const name = err?.name || "";
  const msg = (err?.message || "").toLowerCase();
  if (name === "PasswordException" || msg.includes("password")) {
    return new PdfRenderError(
      "Encrypted PDFs cannot be opened in the editor.",
      "ENCRYPTED_PDF"
    );
  }
  if (name === "InvalidPDFException" || msg.includes("invalid pdf")) {
    return new PdfRenderError(
      "The PDF file is invalid or corrupted.",
      "INVALID_PDF"
    );
  }
  if (err instanceof PdfRenderError) {
    return err;
  }
  return new PdfRenderError(
    err?.message || "Unable to load or render PDF document.",
    "PDF_LOAD_FAILED"
  );
}

/**
 * Load an ArrayBuffer/Uint8Array PDF safely via PDF.js without exposing raw worker internals.
 */
export async function loadPdfDocument(data) {
  ensurePdfJsWorker();
  const bytes = normalizeBytes(data);
  if (!hasPdfHeader(bytes)) {
    throw new PdfRenderError(
      "The selected file is not a valid PDF document.",
      "INVALID_PDF_HEADER"
    );
  }

  // Pass a copy so PDF.js worker transfers do not detach caller-owned buffers unexpectedly
  const copy = new Uint8Array(bytes);
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: copy,
      useWorkerFetch: false,
      isEvalSupported: false,
    });
    const pdfDocument = await loadingTask.promise;
    return {
      pdfDocument,
      numPages: pdfDocument.numPages,
      async destroy() {
        try {
          if (typeof pdfDocument.cleanup === "function") {
            await pdfDocument.cleanup();
          }
          if (typeof loadingTask.destroy === "function") {
            await loadingTask.destroy();
          } else if (typeof pdfDocument.destroy === "function") {
            await pdfDocument.destroy();
          }
        } catch {
          // Ignore teardown errors when component unmounts
        }
      },
    };
  } catch (err) {
    throw mapPdfJsError(err);
  }
}

/**
 * Render a single PDF page onto a HiDPI canvas and populate an optional selectable DOM text layer.
 */
export function renderPdfPage({
  pdfDocument,
  pageNumber,
  canvas,
  textLayerContainer = null,
  zoom = 1.0,
  targetBaseWidth = 720,
}) {
  if (!pdfDocument || !canvas) {
    return {
      promise: Promise.reject(
        new PdfRenderError("PDF document and canvas are required.", "MISSING_TARGET")
      ),
      cancel() {},
    };
  }

  if (
    !Number.isInteger(pageNumber) ||
    pageNumber < 1 ||
    pageNumber > pdfDocument.numPages
  ) {
    return {
      promise: Promise.reject(
        new PdfRenderError(
          `Page ${pageNumber} is out of bounds (1-${pdfDocument.numPages}).`,
          "INVALID_PAGE_NUMBER"
        )
      ),
      cancel() {},
    };
  }

  const safeZoom = Math.min(3.0, Math.max(0.25, Number(zoom) || 1.0));
  let cancelled = false;
  let activeRenderTask = null;
  let activeTextLayer = null;

  const promise = (async () => {
    const page = await pdfDocument.getPage(pageNumber);
    if (cancelled) {
      return null;
    }

    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const fitBaseScale =
      targetBaseWidth > 0 && unscaledViewport.width > 0
        ? Math.min(720, Math.max(420, unscaledViewport.width)) /
          unscaledViewport.width
        : 1.0;
    const effectiveScale = fitBaseScale * safeZoom;
    const viewport = page.getViewport({ scale: effectiveScale });

    const dpr =
      typeof window !== "undefined" && window.devicePixelRatio
        ? Math.min(2, Math.max(1, window.devicePixelRatio))
        : 1;

    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = `${Math.round(viewport.width)}px`;
    canvas.style.height = `${Math.round(viewport.height)}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new PdfRenderError("Canvas 2D context is unavailable.", "CANVAS_UNAVAILABLE");
    }

    const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null;
    activeRenderTask = page.render({
      canvasContext: ctx,
      transform,
      viewport,
    });
    await activeRenderTask.promise;

    if (cancelled) {
      return null;
    }

    let textItemCount = 0;
    if (textLayerContainer) {
      textLayerContainer.innerHTML = "";
      textLayerContainer.style.width = `${Math.round(viewport.width)}px`;
      textLayerContainer.style.height = `${Math.round(viewport.height)}px`;
      textLayerContainer.style.setProperty("--total-scale-factor", String(viewport.scale));

      const textContent = await page.getTextContent();
      if (cancelled) {
        return null;
      }
      textItemCount = Array.isArray(textContent?.items) ? textContent.items.length : 0;

      if (typeof pdfjsLib.TextLayer === "function") {
        activeTextLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerContainer,
          viewport,
        });
        await activeTextLayer.render();
      }
    }

    return {
      pageNumber,
      widthPx: Math.round(viewport.width),
      heightPx: Math.round(viewport.height),
      pdfWidthPt: unscaledViewport.width,
      pdfHeightPt: unscaledViewport.height,
      rotation: page.rotate || 0,
      scale: effectiveScale,
      textItemCount,
    };
  })().catch((err) => {
    if (
      cancelled ||
      err?.name === "RenderingCancelledException" ||
      err instanceof pdfjsLib.RenderingCancelledException
    ) {
      return null;
    }
    throw mapPdfJsError(err);
  });

  return {
    promise,
    cancel() {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        // Ignore cancellation race
      }
      try {
        activeTextLayer?.cancel();
      } catch {
        // Ignore cancellation race
      }
    },
  };
}
