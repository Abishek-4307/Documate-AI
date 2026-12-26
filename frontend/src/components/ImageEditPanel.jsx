import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Crop,
  Download,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Move,
  RefreshCw,
  RotateCw,
  Scissors,
  Trash2,
  Upload,
} from "lucide-react";
import Button from "./Button";
import {
  clamp01,
  clampCropBox,
  validateImageUploadFile,
} from "../utils/imageEditingGeometry";

/**
 * Right-rail inspector panel for Step 4 PDF Image Editing:
 * upload/add new images, browse/select extracted image placements, move, resize, crop,
 * rotate, replace (placement-scoped or shared), and safely delete images.
 */
export default function ImageEditPanel({
  activePage,
  pageImages,
  isLoadingImages,
  pageImagesError,
  onReloadPageImages,
  selectedImage,
  imagePreviewUrl,
  isLoadingPreview,
  onSelectImage,
  onClearSelection,
  onAddImage,
  onMoveImage,
  onResizeImage,
  onCropImage,
  cropPreviewBox,
  onCropPreviewChange,
  onRotateImage,
  onReplaceImage,
  onDeleteImage,
  isMutatingImage,
  imageEditError,
  imageEditResult,
  onDownloadEdited,
  isDownloadingEdited,
}) {
  // Add New Image state
  const [addFile, setAddFile] = useState(null);
  const [addFileError, setAddFileError] = useState("");
  const [addThumbUrl, setAddThumbUrl] = useState("");
  const [addX, setAddX] = useState("0.15");
  const [addY, setAddY] = useState("0.15");
  const [addWidth, setAddWidth] = useState("0.30");
  const [addHeight, setAddHeight] = useState("0.22");
  const [addOpacity, setAddOpacity] = useState(1.0);
  const [addRotation, setAddRotation] = useState("0");
  const [addKeepAspect, setAddKeepAspect] = useState(true);
  const [outputFilename, setOutputFilename] = useState("");

  // Transform state synchronized with selectedImage
  const [moveX, setMoveX] = useState("0.10");
  const [moveY, setMoveY] = useState("0.10");
  const [resizeWidth, setResizeWidth] = useState("0.25");
  const [resizeHeight, setResizeHeight] = useState("0.20");
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);

  // Crop state
  const [cropX, setCropX] = useState("0.00");
  const [cropY, setCropY] = useState("0.00");
  const [cropW, setCropW] = useState("0.80");
  const [cropH, setCropH] = useState("0.80");
  const [cropMode, setCropMode] = useState("clip");
  const [showCropOverlay, setShowCropOverlay] = useState(false);

  // Rotate state
  const [customAngle, setCustomAngle] = useState("90");

  // Replace state
  const [replaceFile, setReplaceFile] = useState(null);
  const [replaceFileError, setReplaceFileError] = useState("");
  const [replaceAllShared, setReplaceAllShared] = useState(false);

  // Two-step Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const imagesList = pageImages?.images || [];

  useEffect(() => {
    if (!addFile) {
      setAddThumbUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(addFile);
    setAddThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [addFile]);

  useEffect(() => {
    setConfirmDeleteId(null);
    setReplaceFile(null);
    setReplaceFileError("");
    setReplaceAllShared(false);
    setShowCropOverlay(false);
    if (!selectedImage) {
      onCropPreviewChange?.(null);
      return;
    }
    setMoveX(selectedImage.bbox.x.toFixed(3));
    setMoveY(selectedImage.bbox.y.toFixed(3));
    setResizeWidth(selectedImage.bbox.width.toFixed(3));
    setResizeHeight(selectedImage.bbox.height.toFixed(3));
  }, [selectedImage, onCropPreviewChange]);

  useEffect(() => {
    if (!selectedImage || !showCropOverlay) {
      onCropPreviewChange?.(null);
      return;
    }
    onCropPreviewChange?.(
      clampCropBox({
        x: Number(cropX),
        y: Number(cropY),
        width: Number(cropW),
        height: Number(cropH),
      })
    );
  }, [selectedImage, showCropOverlay, cropX, cropY, cropW, cropH, onCropPreviewChange]);

  function handleSelectAddFile(e) {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setAddFile(null);
      setAddFileError("");
      return;
    }
    const err = validateImageUploadFile(file);
    if (err) {
      setAddFile(null);
      setAddFileError(err);
      return;
    }
    setAddFileError("");
    setAddFile(file);
  }

  function handleSelectReplaceFile(e) {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setReplaceFile(null);
      setReplaceFileError("");
      return;
    }
    const err = validateImageUploadFile(file);
    if (err) {
      setReplaceFile(null);
      setReplaceFileError(err);
      return;
    }
    setReplaceFileError("");
    setReplaceFile(file);
  }

  function handleSubmitAdd(e) {
    e.preventDefault();
    const err = validateImageUploadFile(addFile);
    if (err) {
      setAddFileError(err);
      return;
    }
    onAddImage({
      file: addFile,
      pageNumber: activePage,
      x: clamp01(Number(addX)),
      y: clamp01(Number(addY)),
      width: Math.max(0.02, clamp01(Number(addWidth))),
      height: Math.max(0.02, clamp01(Number(addHeight))),
      opacity: Math.max(0.05, Math.min(1, Number(addOpacity) || 1)),
      rotation: Number(addRotation) || 0,
      keepAspectRatio: addKeepAspect,
      outputFilename,
    });
  }

  function handleResizeWidthChange(val) {
    setResizeWidth(val);
    if (keepAspectRatio && selectedImage && selectedImage.bbox.width > 0) {
      const parsedW = Number(val);
      if (Number.isFinite(parsedW) && parsedW > 0) {
        const ratio = selectedImage.bbox.width / Math.max(selectedImage.bbox.height, 1e-4);
        setResizeHeight(Math.min(1, parsedW / ratio).toFixed(3));
      }
    }
  }

  function handleResizeHeightChange(val) {
    setResizeHeight(val);
    if (keepAspectRatio && selectedImage && selectedImage.bbox.height > 0) {
      const parsedH = Number(val);
      if (Number.isFinite(parsedH) && parsedH > 0) {
        const ratio = selectedImage.bbox.width / Math.max(selectedImage.bbox.height, 1e-4);
        setResizeWidth(Math.min(1, parsedH * ratio).toFixed(3));
      }
    }
  }

  return (
    <aside
      data-testid="image-edit-panel"
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            PDF Image Editor
          </h2>
          <p className="text-xs text-slate-500">
            Page {activePage} — click any image on stage to edit or add a new image.
          </p>
        </div>
        <button
          type="button"
          aria-label="Reload page images"
          onClick={onReloadPageImages}
          disabled={isLoadingImages}
          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoadingImages ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Add New Image Uploader */}
      <form
        onSubmit={handleSubmitAdd}
        className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <ImagePlus className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <span>Add New Image</span>
        </div>

        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-emerald-500">
          <Upload className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          <span>{addFile ? addFile.name : "Choose PNG, JPG, or WebP"}</span>
          <input
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            onChange={handleSelectAddFile}
            data-testid="add-image-file-input"
            className="sr-only"
          />
        </label>

        {addFileError && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            {addFileError}
          </p>
        )}

        {addThumbUrl && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5">
            <img
              src={addThumbUrl}
              alt="New image upload preview"
              className="h-10 w-10 rounded object-contain bg-slate-100"
            />
            <span className="truncate text-[11px] text-slate-600">
              Ready to place on page {activePage}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>X (0-1)</span>
            <input
              type="number"
              step="0.01"
              min="0"
              max="0.98"
              value={addX}
              onChange={(e) => setAddX(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>Y (0-1)</span>
            <input
              type="number"
              step="0.01"
              min="0"
              max="0.98"
              value={addY}
              onChange={(e) => setAddY(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>Width (0-1)</span>
            <input
              type="number"
              step="0.01"
              min="0.02"
              max="1"
              value={addWidth}
              onChange={(e) => setAddWidth(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>Height (0-1)</span>
            <input
              type="number"
              step="0.01"
              min="0.02"
              max="1"
              value={addHeight}
              onChange={(e) => setAddHeight(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>Opacity ({Math.round(addOpacity * 100)}%)</span>
            <input
              type="range"
              min="0.05"
              max="1"
              step="0.05"
              value={addOpacity}
              onChange={(e) => setAddOpacity(Number(e.target.value))}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-slate-600">
            <span>Rotation (°)</span>
            <input
              type="number"
              min="-360"
              max="360"
              step="15"
              value={addRotation}
              onChange={(e) => setAddRotation(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
        </div>

        <label className="flex items-center gap-1.5 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={addKeepAspect}
            onChange={(e) => setAddKeepAspect(e.target.checked)}
          />
          <span>Preserve aspect ratio</span>
        </label>

        <Button
          type="submit"
          size="sm"
          disabled={!addFile || isMutatingImage}
          className="w-full"
        >
          {isMutatingImage ? "Applying..." : "Place Image on Page"}
        </Button>
      </form>

      {/* Extracted Image Placements Inventory */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
          <span>Detected Images ({imagesList.length})</span>
          {selectedImage && (
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] font-medium text-blue-600 hover:underline"
            >
              Clear selection
            </button>
          )}
        </div>

        {isLoadingImages && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
            <span>Scanning page {activePage} for images...</span>
          </div>
        )}

        {pageImagesError && (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {pageImagesError}
          </p>
        )}

        {!isLoadingImages && !pageImagesError && imagesList.length === 0 && (
          <p
            data-testid="no-page-images-notice"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500"
          >
            No embedded images found on page {activePage}. Use &ldquo;Add New Image&rdquo; above to insert one.
          </p>
        )}

        {imagesList.length > 0 && (
          <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
            {imagesList.map((img, idx) => {
              const active = selectedImage?.image_id === img.image_id;
              return (
                <button
                  key={img.image_id}
                  type="button"
                  onClick={() => onSelectImage(img)}
                  data-testid={`image-list-item-${idx}`}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-all ${
                    active
                      ? "border-emerald-600 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-600"
                      : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span className="truncate font-medium">
                      Image {idx + 1} ({img.pixel_width}×{img.pixel_height})
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {img.is_shared_resource && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Shared×{img.occurrence_count}
                      </span>
                    )}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600">
                      {img.format_detected}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Image Operations */}
      {selectedImage && (
        <div
          data-testid="selected-image-controls"
          className="space-y-3 border-t border-slate-200 pt-3"
        >
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-white">
              {isLoadingPreview ? (
                <Loader2 className="h-4 w-4 animate-spin text-emerald-600" aria-hidden="true" />
              ) : imagePreviewUrl ? (
                <img
                  src={imagePreviewUrl}
                  alt="Selected PDF image preview"
                  className="h-full w-full object-contain"
                />
              ) : (
                <ImageIcon className="h-5 w-5 text-slate-400" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 text-[11px] text-slate-700">
              <p className="font-semibold text-slate-900">
                {selectedImage.pixel_width}×{selectedImage.pixel_height}px ·{" "}
                {selectedImage.format_detected.toUpperCase()}
              </p>
              <p>
                Rot: {selectedImage.rotation_deg}° ·{" "}
                {selectedImage.has_transparency ? "Alpha" : "Opaque"}
                {selectedImage.is_clipped ? " · Clipped" : ""}
              </p>
              {selectedImage.is_shared_resource && (
                <p className="mt-0.5 font-medium text-amber-800">
                  Shared resource ({selectedImage.occurrence_count} placements) — edits default to this placement only.
                </p>
              )}
            </div>
          </div>

          {/* Move & Resize */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Move className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>Move &amp; Resize</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <label className="flex flex-col gap-0.5">
                <span className="text-slate-600">Move X</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  aria-label="Move X"
                  value={moveX}
                  onChange={(e) => setMoveX(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-slate-600">Move Y</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  aria-label="Move Y"
                  value={moveY}
                  onChange={(e) => setMoveY(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isMutatingImage}
              onClick={() =>
                onMoveImage({
                  selector: {
                    page_number: activePage,
                    image_id: selectedImage.image_id,
                  },
                  x: clamp01(Number(moveX)),
                  y: clamp01(Number(moveY)),
                  outputFilename: outputFilename || undefined,
                })
              }
              className="w-full"
            >
              Apply Move
            </Button>

            <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
              <label className="flex flex-col gap-0.5">
                <span className="text-slate-600">Width</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.02"
                  max="1"
                  aria-label="Resize Width"
                  value={resizeWidth}
                  onChange={(e) => handleResizeWidthChange(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-slate-600">Height</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.02"
                  max="1"
                  aria-label="Resize Height"
                  value={resizeHeight}
                  onChange={(e) => handleResizeHeightChange(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={keepAspectRatio}
                onChange={(e) => setKeepAspectRatio(e.target.checked)}
              />
              <span>Lock aspect ratio</span>
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isMutatingImage}
              onClick={() =>
                onResizeImage({
                  selector: {
                    page_number: activePage,
                    image_id: selectedImage.image_id,
                  },
                  width: Math.max(0.02, clamp01(Number(resizeWidth))),
                  height: Math.max(0.02, clamp01(Number(resizeHeight))),
                  keep_aspect_ratio: keepAspectRatio,
                  outputFilename: outputFilename || undefined,
                })
              }
              className="w-full"
            >
              Apply Resize
            </Button>
          </div>

          {/* Crop */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span className="flex items-center gap-1.5">
                <Crop className="h-3.5 w-3.5 text-violet-600" aria-hidden="true" />
                <span>Crop Image</span>
              </span>
              <label className="flex items-center gap-1 text-[11px] font-normal text-slate-600">
                <input
                  type="checkbox"
                  checked={showCropOverlay}
                  onChange={(e) => setShowCropOverlay(e.target.checked)}
                />
                <span>Preview box</span>
              </label>
            </div>
            <div className="grid grid-cols-4 gap-1 text-[11px]">
              <input
                type="number"
                step="0.05"
                min="0"
                max="0.9"
                aria-label="Crop X"
                value={cropX}
                onChange={(e) => setCropX(e.target.value)}
                title="Crop X"
                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
              />
              <input
                type="number"
                step="0.05"
                min="0"
                max="0.9"
                aria-label="Crop Y"
                value={cropY}
                onChange={(e) => setCropY(e.target.value)}
                title="Crop Y"
                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
              />
              <input
                type="number"
                step="0.05"
                min="0.05"
                max="1"
                aria-label="Crop Width"
                value={cropW}
                onChange={(e) => setCropW(e.target.value)}
                title="Crop Width"
                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
              />
              <input
                type="number"
                step="0.05"
                min="0.05"
                max="1"
                aria-label="Crop Height"
                value={cropH}
                onChange={(e) => setCropH(e.target.value)}
                title="Crop Height"
                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
              />
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <select
                aria-label="Crop Mode"
                value={cropMode}
                onChange={(e) => setCropMode(e.target.value)}
                className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="clip">PDF Clip (Non-destructive)</option>
                <option value="permanent">Permanent Pixel Crop</option>
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isMutatingImage}
                onClick={() =>
                  onCropImage({
                    selector: {
                      page_number: activePage,
                      image_id: selectedImage.image_id,
                    },
                    crop_box: clampCropBox({
                      x: Number(cropX),
                      y: Number(cropY),
                      width: Number(cropW),
                      height: Number(cropH),
                    }),
                    crop_mode: cropMode,
                    outputFilename: outputFilename || undefined,
                  })
                }
              >
                <Scissors className="mr-1 h-3 w-3" aria-hidden="true" />
                Apply Crop
              </Button>
            </div>
          </div>

          {/* Rotate */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <RotateCw className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
              <span>Rotate Image</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[90, 180, -90].map((deg) => (
                <button
                  key={deg}
                  type="button"
                  disabled={isMutatingImage}
                  onClick={() =>
                    onRotateImage({
                      selector: {
                        page_number: activePage,
                        image_id: selectedImage.image_id,
                      },
                      angle: deg,
                      outputFilename: outputFilename || undefined,
                    })
                  }
                  className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  {deg > 0 ? `+${deg}°` : `${deg}°`}
                </button>
              ))}
              <div className="flex flex-1 items-center gap-1">
                <input
                  type="number"
                  min="-360"
                  max="360"
                  step="5"
                  aria-label="Custom rotation angle"
                  value={customAngle}
                  onChange={(e) => setCustomAngle(e.target.value)}
                  className="w-16 rounded border border-slate-300 px-1.5 py-1 text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isMutatingImage}
                  onClick={() =>
                    onRotateImage({
                      selector: {
                        page_number: activePage,
                        image_id: selectedImage.image_id,
                      },
                      angle: Number(customAngle) || 90,
                      outputFilename: outputFilename || undefined,
                    })
                  }
                >
                  Rotate
                </Button>
              </div>
            </div>
          </div>

          {/* Replace */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
            <p className="text-xs font-semibold text-slate-800">Replace Image</p>
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 hover:border-blue-500">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="truncate">
                {replaceFile ? replaceFile.name : "Upload replacement image"}
              </span>
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                onChange={handleSelectReplaceFile}
                data-testid="replace-image-file-input"
                className="sr-only"
              />
            </label>
            {replaceFileError && (
              <p role="alert" className="text-xs text-rose-600">
                {replaceFileError}
              </p>
            )}
            {selectedImage.is_shared_resource && (
              <label className="flex items-center gap-1.5 text-[11px] text-amber-800">
                <input
                  type="checkbox"
                  checked={replaceAllShared}
                  onChange={(e) => setReplaceAllShared(e.target.checked)}
                />
                <span>
                  Replace all {selectedImage.occurrence_count} shared occurrences
                </span>
              </label>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!replaceFile || isMutatingImage}
              onClick={() =>
                onReplaceImage({
                  file: replaceFile,
                  selector: {
                    page_number: activePage,
                    image_id: selectedImage.image_id,
                  },
                  replaceAllShared,
                  keepAspectRatio,
                  outputFilename,
                })
              }
              className="w-full"
            >
              Replace Selected Image
            </Button>
          </div>

          {/* Delete (two-step confirmation) */}
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5">
            {confirmDeleteId === selectedImage.image_id ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-rose-800">
                  Remove this image placement from the saved PDF?
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isMutatingImage}
                    onClick={() =>
                      onDeleteImage({
                        selector: {
                          page_number: activePage,
                          image_id: selectedImage.image_id,
                        },
                        output_filename: outputFilename.trim() || undefined,
                      })
                    }
                    className="flex-1 bg-rose-600 text-white hover:bg-rose-700"
                  >
                    Confirm Delete
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isMutatingImage}
                    onClick={() => setConfirmDeleteId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={isMutatingImage}
                onClick={() => setConfirmDeleteId(selectedImage.image_id)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete Selected Image</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Optional Output Filename */}
      <div className="border-t border-slate-100 pt-2">
        <label className="block text-[11px] font-medium text-slate-600">
          Output Filename (optional)
          <input
            type="text"
            placeholder="e.g. document_images_edited.pdf"
            value={outputFilename}
            onChange={(e) => setOutputFilename(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
          />
        </label>
      </div>

      {/* Feedback & Download */}
      {imageEditError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{imageEditError}</span>
        </div>
      )}

      {imageEditResult && (
        <div
          data-testid="image-edit-success"
          className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
        >
          <div className="flex items-start gap-1.5 font-semibold">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{imageEditResult.message}</span>
          </div>
          {Array.isArray(imageEditResult.warnings) &&
            imageEditResult.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-800">
                {imageEditResult.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          <Button
            type="button"
            size="sm"
            onClick={onDownloadEdited}
            disabled={isDownloadingEdited}
            className="w-full"
          >
            <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isDownloadingEdited ? "Downloading..." : "Download Edited PDF"}
            </span>
          </Button>
        </div>
      )}
    </aside>
  );
}
