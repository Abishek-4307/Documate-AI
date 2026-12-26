import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bold,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Eraser,
  FilePenLine,
  FolderOpen,
  Highlighter,
  Image as ImageIcon,
  Info,
  Italic,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  MousePointer,
  PenTool,
  Redo2,
  Save,
  Square,
  SquarePen,
  Trash2,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Button from "../components/Button";
import DocumentSelector from "../components/DocumentSelector";
import ExistingTextEditPanel from "../components/ExistingTextEditPanel";
import ImageEditPanel from "../components/ImageEditPanel";
import PageHeader from "../components/PageHeader";
import PageManagementWorkspace from "../components/PageManagementWorkspace";
import PdfEditorCanvas from "../components/PdfEditorCanvas";
import PdfJsPageRenderer from "../components/PdfJsPageRenderer";
import * as apiService from "../services/api";
import {
  applyPdfEdits,
  downloadDocument,
  getEditingDocumentMetadata,
  getEditingPagePreview,
} from "../services/api";
import {
  buildApplyEditsPayload,
  DEFAULT_FONT_FAMILY,
  FONT_FAMILY_OPTIONS,
  MAX_OPERATIONS,
} from "../utils/editorGeometry";
import {
  buildInitialFormattingFromTarget,
  buildReplaceTextRequestPayload,
  flattenExtractedSpans,
} from "../utils/textSelectionGeometry";
import { formatFileSize } from "../utils/fileValidation";

const EDITOR_TOOLS = [
  { id: "select", label: "Select", icon: MousePointer },
  { id: "text", label: "Text", icon: Type },
  { id: "textbox", label: "Text Box", icon: SquarePen },
  { id: "highlight", label: "Highlight", icon: Highlighter },
  { id: "rect", label: "Rectangle", icon: Square },
  { id: "circle", label: "Circle", icon: Circle },
  { id: "line", label: "Line", icon: Minus },
  { id: "freehand", label: "Freehand", icon: PenTool },
];

const INITIAL_STYLE = {
  text: "Annotation text",
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 16,
  bold: false,
  italic: false,
  underline: false,
  lineSpacing: 1.25,
  color: "#1e293b",
  highlightColor: "#fde047",
  fillColor: "#dbeafe",
  useFill: false,
  borderColor: "#2563eb",
  useBorder: true,
  borderWidth: 1.5,
  strokeWidth: 2.5,
  opacity: 0.9,
  align: "left",
};

export default function EditPdfPage() {
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [showDocPicker, setShowDocPicker] = useState(true);
  const [metadata, setMetadata] = useState(null);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState("");

  const [activePage, setActivePage] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [editorMode, setEditorMode] = useState("overlay"); // "overlay" | "existing_text"
  const [activeTool, setActiveTool] = useState("text");
  const [toolStyle, setToolStyle] = useState(INITIAL_STYLE);
  const [fontOptions, setFontOptions] = useState(FONT_FAMILY_OPTIONS);
  const [fontCapabilities, setFontCapabilities] = useState(null);
  const [usePdfJsPreview, setUsePdfJsPreview] = useState(false);
  const [pdfJsBytes, setPdfJsBytes] = useState(null);
  const [isLoadingPdfJsBytes, setIsLoadingPdfJsBytes] = useState(false);
  const [pdfJsLoadError, setPdfJsLoadError] = useState("");

  // Step 3: Genuine Existing-Text Extraction, Selection, Resolution & Replacement state
  const [pageText, setPageText] = useState(null);
  const [isLoadingPageText, setIsLoadingPageText] = useState(false);
  const [pageTextError, setPageTextError] = useState("");
  const [selectedSpanIds, setSelectedSpanIds] = useState([]);
  const [selectionBox, setSelectionBox] = useState(null);
  const [isResolvingTarget, setIsResolvingTarget] = useState(false);
  const [resolutionError, setResolutionError] = useState("");
  const [resolvedTarget, setResolvedTarget] = useState(null);
  const [existingReplacementText, setExistingReplacementText] = useState("");
  const [existingFormatting, setExistingFormatting] = useState(null);
  const [existingInitialFormatting, setExistingInitialFormatting] = useState(null);
  const [showClientPreview, setShowClientPreview] = useState(true);
  const [allowMarginExpansion, setAllowMarginExpansion] = useState(true);
  const [existingOutputFilename, setExistingOutputFilename] = useState("");
  const [isReplacingText, setIsReplacingText] = useState(false);
  const [replaceError, setReplaceError] = useState("");
  const [replaceResult, setReplaceResult] = useState(null);
  const [isDownloadingReplaced, setIsDownloadingReplaced] = useState(false);

  const pageTextCacheRef = useRef({});
  const pdfBytesDocIdRef = useRef(null);
  const textFetchSeqRef = useRef(0);
  const resolveSeqRef = useRef(0);

  // Step 4: Advanced PDF Image Editing state
  const [pageImages, setPageImages] = useState(null);
  const [isLoadingImages, setIsLoadingImages] = useState(false);
  const [pageImagesError, setPageImagesError] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [isLoadingImagePreview, setIsLoadingImagePreview] = useState(false);
  const [cropPreviewBox, setCropPreviewBox] = useState(null);
  const [isMutatingImage, setIsMutatingImage] = useState(false);
  const [imageEditError, setImageEditError] = useState("");
  const [imageEditResult, setImageEditResult] = useState(null);
  const [isDownloadingImageEdited, setIsDownloadingImageEdited] = useState(false);

  const pageImagesCacheRef = useRef({});
  const imageFetchSeqRef = useRef(0);
  const imagePreviewUrlRef = useRef("");
  const preserveImageSelectionRef = useRef(false);

  // Step 5: PDF Page Management state
  const [pageInfoData, setPageInfoData] = useState(null);
  const [isLoadingPageInfo, setIsLoadingPageInfo] = useState(false);
  const [pageInfoError, setPageInfoError] = useState("");
  const [availableDocuments, setAvailableDocuments] = useState([]);
  const [isMutatingPages, setIsMutatingPages] = useState(false);
  const [pageEditError, setPageEditError] = useState("");
  const [pageEditResult, setPageEditResult] = useState(null);
  const [splitResult, setSplitResult] = useState(null);
  const pageInfoFetchSeqRef = useRef(0);
  const activeDocIdRef = useRef(null);

  // Lightweight saved-document revision Undo/Redo stack across structural/text/image modes
  const [docRevisionHistory, setDocRevisionHistory] = useState({
    past: [],
    future: [],
  });

  // Lazy preview & thumbnail URL caches
  const [previewUrls, setPreviewUrls] = useState({});
  const [thumbnailUrls, setThumbnailUrls] = useState({});
  const [loadingPreviewPage, setLoadingPreviewPage] = useState(null);
  const [previewError, setPreviewError] = useState("");

  // Track created blob URLs for deterministic cleanup
  const createdUrlsRef = useRef([]);
  const previewCacheRef = useRef({});
  const thumbCacheRef = useRef({});

  // Undo / redo history of overlay operations across all pages
  const [history, setHistory] = useState({
    past: [],
    present: [],
    future: [],
  });
  const [selectedId, setSelectedId] = useState(null);

  const [outputFilename, setOutputFilename] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveResult, setSaveResult] = useState(null);

  const revokeAllUrls = useCallback(() => {
    createdUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    });
    createdUrlsRef.current = [];
    previewCacheRef.current = {};
    thumbCacheRef.current = {};
    setPreviewUrls({});
    setThumbnailUrls({});
    if (imagePreviewUrlRef.current) {
      try {
        URL.revokeObjectURL(imagePreviewUrlRef.current);
      } catch {
        // Ignore cleanup errors
      }
      imagePreviewUrlRef.current = "";
      setImagePreviewUrl("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    try {
      if (
        Object.keys(apiService).includes("getEditingFonts") &&
        typeof apiService.getEditingFonts === "function"
      ) {
        Promise.resolve(apiService.getEditingFonts())
          .then((res) => {
            if (!active || !Array.isArray(res?.families)) return;
            setFontCapabilities(res);
            const available = res.families.filter((f) => f.available);
            if (available.length > 0) {
              setFontOptions(
                available.map((f) => {
                  const known = FONT_FAMILY_OPTIONS.find(
                    (opt) => opt.family_id === f.family_id
                  );
                  return {
                    family_id: f.family_id,
                    display_name: f.display_name,
                    css_stack:
                      known?.css_stack || FONT_FAMILY_OPTIONS[0].css_stack,
                  };
                })
              );
            }
          })
          .catch(() => {
            // Retain built-in default font list cleanly if capabilities call fails
          });
      }
    } catch {
      // Retain built-in default font list cleanly when mocked partially in tests
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  const clearExistingTextSelection = useCallback(() => {
    resolveSeqRef.current += 1;
    setSelectedSpanIds([]);
    setSelectionBox(null);
    setIsResolvingTarget(false);
    setResolutionError("");
    setResolvedTarget(null);
    setExistingReplacementText("");
    setExistingFormatting(null);
    setExistingInitialFormatting(null);
    setReplaceError("");
  }, []);

  const ensurePdfJsBytesLoaded = useCallback(async (docId, forceReload = false) => {
    if (!docId) return;
    if (!forceReload && pdfBytesDocIdRef.current === docId) return;
    if (
      !Object.keys(apiService).includes("getDocumentPdfBytes") ||
      typeof apiService.getDocumentPdfBytes !== "function"
    ) {
      return;
    }
    setIsLoadingPdfJsBytes(true);
    setPdfJsLoadError("");
    try {
      const buf = await apiService.getDocumentPdfBytes(docId);
      pdfBytesDocIdRef.current = docId;
      setPdfJsBytes(buf);
    } catch (err) {
      setPdfJsLoadError(err?.message || "Unable to load PDF bytes for PDF.js view.");
    } finally {
      setIsLoadingPdfJsBytes(false);
    }
  }, []);

  const loadPageTextForExistingMode = useCallback(
    async (docId, pageNum, { forceRefresh = false } = {}) => {
      if (!docId || !pageNum) return;
      if (
        !Object.keys(apiService).includes("getEditingPageText") ||
        typeof apiService.getEditingPageText !== "function"
      ) {
        return;
      }
      const cacheKey = `${docId}:${pageNum}`;
      if (!forceRefresh && pageTextCacheRef.current[cacheKey]) {
        setPageText(pageTextCacheRef.current[cacheKey]);
        setPageTextError("");
        setIsLoadingPageText(false);
        return;
      }

      const seq = ++textFetchSeqRef.current;
      setIsLoadingPageText(true);
      setPageTextError("");
      try {
        const res = await apiService.getEditingPageText(docId, {
          pageNumber: pageNum,
          includeChars: false,
        });
        if (seq !== textFetchSeqRef.current) return;
        pageTextCacheRef.current[cacheKey] = res;
        setPageText(res);
      } catch (err) {
        if (seq !== textFetchSeqRef.current) return;
        setPageText(null);
        setPageTextError(
          err?.message || `Unable to extract editable text from page ${pageNum}.`
        );
      } finally {
        if (seq === textFetchSeqRef.current) {
          setIsLoadingPageText(false);
        }
      }
    },
    []
  );

  // Clear stale existing-text and image selection cleanly whenever activePage or selectedDoc changes
  useEffect(() => {
    clearExistingTextSelection();
    if (preserveImageSelectionRef.current) {
      preserveImageSelectionRef.current = false;
    } else {
      setSelectedImage(null);
    }
    setCropPreviewBox(null);
    setImageEditError("");
  }, [activePage, selectedDoc?.id, clearExistingTextSelection]);

  const loadPageImagesForImageMode = useCallback(
    async (docId, pageNum, { forceRefresh = false } = {}) => {
      if (!docId || !pageNum) return null;
      if (
        !Object.keys(apiService).includes("getEditingPageImages") ||
        typeof apiService.getEditingPageImages !== "function"
      ) {
        return null;
      }
      const cacheKey = `${docId}:${pageNum}`;
      if (!forceRefresh && pageImagesCacheRef.current[cacheKey]) {
        setPageImages(pageImagesCacheRef.current[cacheKey]);
        setPageImagesError("");
        setIsLoadingImages(false);
        return pageImagesCacheRef.current[cacheKey];
      }

      const seq = ++imageFetchSeqRef.current;
      setIsLoadingImages(true);
      setPageImagesError("");
      try {
        const res = await apiService.getEditingPageImages(docId, {
          pageNumber: pageNum,
        });
        if (seq !== imageFetchSeqRef.current) return null;
        pageImagesCacheRef.current[cacheKey] = res;
        setPageImages(res);
        return res;
      } catch (err) {
        if (seq !== imageFetchSeqRef.current) return null;
        setPageImages(null);
        setPageImagesError(
          err?.message || `Unable to extract images from page ${pageNum}.`
        );
        return null;
      } finally {
        if (seq === imageFetchSeqRef.current) {
          setIsLoadingImages(false);
        }
      }
    },
    []
  );

  // Lazy-load PDF.js bytes and backend page text when in Edit Existing Text mode
  useEffect(() => {
    if (editorMode !== "existing_text" || !selectedDoc || !metadata) return;
    ensurePdfJsBytesLoaded(selectedDoc.id);
    loadPageTextForExistingMode(selectedDoc.id, activePage);
  }, [
    editorMode,
    selectedDoc,
    metadata,
    activePage,
    ensurePdfJsBytesLoaded,
    loadPageTextForExistingMode,
  ]);

  // Lazy-load PDF.js bytes and extracted page image placements when in Image Edit mode
  useEffect(() => {
    if (editorMode !== "image_edit" || !selectedDoc || !metadata) return;
    ensurePdfJsBytesLoaded(selectedDoc.id);
    loadPageImagesForImageMode(selectedDoc.id, activePage);
  }, [
    editorMode,
    selectedDoc,
    metadata,
    activePage,
    ensurePdfJsBytesLoaded,
    loadPageImagesForImageMode,
  ]);

  // Fetch authenticated preview thumbnail when a PDF image placement is selected
  useEffect(() => {
    let cancelled = false;
    if (imagePreviewUrlRef.current) {
      URL.revokeObjectURL(imagePreviewUrlRef.current);
      imagePreviewUrlRef.current = "";
    }
    setImagePreviewUrl("");

    if (
      editorMode !== "image_edit" ||
      !selectedDoc ||
      !selectedImage?.image_id ||
      !Object.keys(apiService).includes("getEditingImagePreviewBlob") ||
      typeof apiService.getEditingImagePreviewBlob !== "function"
    ) {
      return undefined;
    }

    setIsLoadingImagePreview(true);
    Promise.resolve(
      apiService.getEditingImagePreviewBlob(
        selectedDoc.id,
        activePage,
        selectedImage.image_id
      )
    )
      .then((blob) => {
        if (cancelled || !blob) return;
        const url = URL.createObjectURL(blob);
        imagePreviewUrlRef.current = url;
        setImagePreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setImagePreviewUrl("");
      })
      .finally(() => {
        if (!cancelled) setIsLoadingImagePreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editorMode, selectedDoc?.id, activePage, selectedImage?.image_id]);

  const loadPageInfoForManageMode = useCallback(async (docId) => {
    if (!docId) return null;
    if (
      !Object.keys(apiService).includes("getPageManagementInfo") ||
      typeof apiService.getPageManagementInfo !== "function"
    ) {
      return null;
    }
    const seq = ++pageInfoFetchSeqRef.current;
    setIsLoadingPageInfo(true);
    setPageInfoError("");
    try {
      const res = await apiService.getPageManagementInfo(docId);
      if (seq !== pageInfoFetchSeqRef.current) return null;
      setPageInfoData(res);
      return res;
    } catch (err) {
      if (seq !== pageInfoFetchSeqRef.current) return null;
      setPageInfoData(null);
      setPageInfoError(
        err?.message || "Unable to load detailed page management information."
      );
      return null;
    } finally {
      if (seq === pageInfoFetchSeqRef.current) {
        setIsLoadingPageInfo(false);
      }
    }
  }, []);

  const refreshAvailableDocumentsList = useCallback(async () => {
    if (
      !Object.keys(apiService).includes("listDocuments") ||
      typeof apiService.listDocuments !== "function"
    ) {
      return;
    }
    try {
      const data = await apiService.listDocuments({ page: 1, page_size: 100 });
      if (Array.isArray(data?.items)) {
        setAvailableDocuments(data.items);
      }
    } catch {
      // Non-fatal fallback
    }
  }, []);

  // Lazy-load page management info, PDF.js bytes, and owned docs list when in Manage Pages mode
  useEffect(() => {
    if (editorMode !== "manage_pages" || !selectedDoc || !metadata) return;
    ensurePdfJsBytesLoaded(selectedDoc.id);
    loadPageInfoForManageMode(selectedDoc.id);
    refreshAvailableDocumentsList();
  }, [
    editorMode,
    selectedDoc?.id,
    metadata,
    ensurePdfJsBytesLoaded,
    loadPageInfoForManageMode,
    refreshAvailableDocumentsList,
  ]);

  useEffect(() => {
    activeDocIdRef.current = selectedDoc?.id || null;
  }, [selectedDoc?.id]);

  const loadMetadataForDoc = useCallback(
    async (doc, { resetRevisions = true } = {}) => {
      if (!doc) return;
      activeDocIdRef.current = doc.id;
      revokeAllUrls();
      pageTextCacheRef.current = {};
      pageImagesCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      textFetchSeqRef.current += 1;
      imageFetchSeqRef.current += 1;
      pageInfoFetchSeqRef.current += 1;
      clearExistingTextSelection();
      setPageText(null);
      setPageTextError("");
      setPageImages(null);
      setPageImagesError("");
      setSelectedImage(null);
      setCropPreviewBox(null);
      setImageEditError("");
      setImageEditResult(null);
      setPageInfoData(null);
      setPageInfoError("");
      setPageEditError("");
      setPageEditResult(null);
      setSplitResult(null);
      setReplaceResult(null);
      setMetadata(null);
      setMetaError("");
      setPreviewError("");
      setSaveError("");
      setSaveResult(null);
      setHistory({ past: [], present: [], future: [] });
      if (resetRevisions) {
        setDocRevisionHistory({ past: [], future: [] });
      }
      setSelectedId(null);
      setActivePage(1);
      setUsePdfJsPreview(false);
      setPdfJsBytes(null);
      setPdfJsLoadError("");
      setIsLoadingMeta(true);

      try {
        const meta = await getEditingDocumentMetadata(doc.id);
        setMetadata(meta);
        setShowDocPicker(false);
      } catch (err) {
        setMetaError(err.message || "Unable to load PDF metadata for editing.");
      } finally {
        setIsLoadingMeta(false);
      }
    },
    [revokeAllUrls, clearExistingTextSelection]
  );

  const pushDocumentRevisionSnapshot = useCallback(
    (actionLabel) => {
      if (!selectedDoc) return;
      const snap = {
        document: selectedDoc,
        activePage,
        editorMode,
        actionLabel: actionLabel || "Edit PDF",
      };
      setDocRevisionHistory((prev) => ({
        past: [...prev.past.slice(-19), snap],
        future: [],
      }));
    },
    [selectedDoc, activePage, editorMode]
  );

  const restoreDocumentRevision = useCallback(
    async (snapshot) => {
      if (!snapshot?.document) return;
      const targetDoc = snapshot.document;
      const targetPage = Math.max(
        1,
        Math.min(snapshot.activePage || 1, targetDoc.page_count || 1)
      );
      const targetMode = snapshot.editorMode || editorMode;

      activeDocIdRef.current = targetDoc.id;
      revokeAllUrls();
      pageTextCacheRef.current = {};
      pageImagesCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      textFetchSeqRef.current += 1;
      imageFetchSeqRef.current += 1;
      pageInfoFetchSeqRef.current += 1;
      clearExistingTextSelection();
      setSelectedImage(null);
      setCropPreviewBox(null);
      setImageEditError("");
      setImageEditResult(null);
      setPageEditError("");
      setPageEditResult(null);
      setSplitResult(null);
      setReplaceError("");
      setReplaceResult(null);
      setHistory({ past: [], present: [], future: [] });
      setSelectedId(null);

      setSelectedDoc(targetDoc);
      setActivePage(targetPage);
      setEditorMode(targetMode);

      try {
        const meta = await getEditingDocumentMetadata(targetDoc.id);
        setMetadata(meta);
      } catch (err) {
        setMetaError(err?.message || "Unable to reload PDF revision metadata.");
      }

      if (targetMode !== "overlay") {
        await Promise.allSettled([
          ensurePdfJsBytesLoaded(targetDoc.id, true),
          targetMode === "existing_text"
            ? loadPageTextForExistingMode(targetDoc.id, targetPage, {
                forceRefresh: true,
              })
            : Promise.resolve(),
          targetMode === "image_edit"
            ? loadPageImagesForImageMode(targetDoc.id, targetPage, {
                forceRefresh: true,
              })
            : Promise.resolve(),
          targetMode === "manage_pages"
            ? loadPageInfoForManageMode(targetDoc.id)
            : Promise.resolve(),
        ]);
      }
    },
    [
      editorMode,
      revokeAllUrls,
      clearExistingTextSelection,
      ensurePdfJsBytesLoaded,
      loadPageTextForExistingMode,
      loadPageImagesForImageMode,
      loadPageInfoForManageMode,
    ]
  );

  async function handleUndoRevision() {
    if (docRevisionHistory.past.length === 0) return;
    const prevSnap = docRevisionHistory.past[docRevisionHistory.past.length - 1];
    const currentSnap = selectedDoc
      ? {
          document: selectedDoc,
          activePage,
          editorMode,
          actionLabel: prevSnap.actionLabel,
        }
      : null;
    setDocRevisionHistory((prev) => ({
      past: prev.past.slice(0, -1),
      future: currentSnap ? [currentSnap, ...prev.future] : prev.future,
    }));
    await restoreDocumentRevision(prevSnap);
  }

  async function handleRedoRevision() {
    if (docRevisionHistory.future.length === 0) return;
    const nextSnap = docRevisionHistory.future[0];
    const currentSnap = selectedDoc
      ? {
          document: selectedDoc,
          activePage,
          editorMode,
          actionLabel: nextSnap.actionLabel,
        }
      : null;
    setDocRevisionHistory((prev) => ({
      past: currentSnap ? [...prev.past.slice(-19), currentSnap] : prev.past,
      future: prev.future.slice(1),
    }));
    await restoreDocumentRevision(nextSnap);
  }

  const fetchPreviewForPage = useCallback(
    async (docId, pageNum) => {
      if (previewCacheRef.current[pageNum]) {
        setPreviewError("");
        return;
      }
      setLoadingPreviewPage(pageNum);
      setPreviewError("");
      try {
        const blob = await getEditingPagePreview(docId, {
          pageNumber: pageNum,
          dpi: 150,
        });
        if (activeDocIdRef.current !== docId) return;
        const url = URL.createObjectURL(blob);
        createdUrlsRef.current.push(url);
        previewCacheRef.current[pageNum] = url;
        setPreviewUrls((prev) => ({ ...prev, [pageNum]: url }));
      } catch (err) {
        if (activeDocIdRef.current === docId) {
          setPreviewError(err.message || `Unable to render preview for page ${pageNum}.`);
        }
      } finally {
        setLoadingPreviewPage((curr) => (curr === pageNum ? null : curr));
      }
    },
    []
  );

  // Fetch active page preview & adjacent thumbnails lazily ONLY in overlay mode
  useEffect(() => {
    if (editorMode !== "overlay" || !selectedDoc || !metadata) return;
    const docId = selectedDoc.id;
    let cancelled = false;

    fetchPreviewForPage(docId, activePage);

    const minThumb = Math.max(1, activePage - 2);
    const maxThumb = Math.min(metadata.page_count, activePage + 2);
    const pagesToThumb = [];
    for (let p = minThumb; p <= maxThumb; p += 1) {
      if (!thumbCacheRef.current[p]) {
        pagesToThumb.push(p);
      }
    }

    if (pagesToThumb.length > 0) {
      Promise.allSettled(
        pagesToThumb.map(async (p) => {
          const blob = await getEditingPagePreview(docId, {
            pageNumber: p,
            dpi: 72,
          });
          if (cancelled || activeDocIdRef.current !== docId) return;
          const url = URL.createObjectURL(blob);
          createdUrlsRef.current.push(url);
          thumbCacheRef.current[p] = url;
          setThumbnailUrls((prev) => ({ ...prev, [p]: url }));
        })
      );
    }

    return () => {
      cancelled = true;
    };
  }, [editorMode, selectedDoc, metadata, activePage, fetchPreviewForPage]);

  function commitOperations(nextPresent) {
    setHistory((prev) => ({
      past: [...prev.past, prev.present],
      present: nextPresent,
      future: [],
    }));
    setSaveResult(null);
    setSaveError("");
  }

  function handleAddOperation(newOp) {
    if (history.present.length >= MAX_OPERATIONS) {
      setSaveError(`Maximum limit of ${MAX_OPERATIONS} operations reached.`);
      return;
    }
    commitOperations([...history.present, newOp]);
    setSelectedId(newOp.id);
  }

  function handleUpdateOperationTransient(updatedOp) {
    setHistory((prev) => ({
      ...prev,
      present: prev.present.map((op) =>
        op.id === updatedOp.id ? updatedOp : op
      ),
    }));
  }

  function handleUpdateOperation(originOp, finalOp) {
    setHistory((prev) => ({
      past: [
        ...prev.past,
        prev.present.map((op) => (op.id === originOp.id ? originOp : op)),
      ],
      present: prev.present.map((op) => (op.id === finalOp.id ? finalOp : op)),
      future: [],
    }));
    setSaveResult(null);
  }

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitOperations(history.present.filter((op) => op.id !== selectedId));
    setSelectedId(null);
  }, [history.present, selectedId]);

  function handleClearCurrentPage() {
    const remaining = history.present.filter(
      (op) => op.page_number !== activePage
    );
    if (remaining.length === history.present.length) return;
    commitOperations(remaining);
    setSelectedId(null);
  }

  function handleUndo() {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
    setSelectedId(null);
  }

  function handleRedo() {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
    setSelectedId(null);
  }

  useEffect(() => {
    function onKeyDown(event) {
      const tag = event.target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        handleDeleteSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, handleDeleteSelected]);

  const currentPageMeta = useMemo(() => {
    if (!metadata?.pages) return null;
    return (
      metadata.pages.find((p) => p.page_number === activePage) ||
      metadata.pages[0] ||
      null
    );
  }, [metadata, activePage]);

  const currentPageOps = useMemo(
    () => history.present.filter((op) => op.page_number === activePage),
    [history.present, activePage]
  );

  const selectedOp = useMemo(
    () => history.present.find((op) => op.id === selectedId) || null,
    [history.present, selectedId]
  );

  function updateSelectedOpField(patch) {
    if (!selectedOp) return;
    commitOperations(
      history.present.map((op) =>
        op.id === selectedOp.id ? { ...op, ...patch } : op
      )
    );
  }

  const extractedSpans = useMemo(
    () => flattenExtractedSpans(pageText),
    [pageText]
  );

  const handleTextSelectionChange = useCallback(
    async (selection) => {
      if (!selectedDoc || !selection?.selector) return;
      const seq = ++resolveSeqRef.current;

      setSelectedSpanIds(
        (selection.matchedSpans || []).map((s) => s.span_id)
      );
      setSelectionBox(selection.selectionBox || null);
      setResolutionError("");
      setReplaceError("");
      setReplaceResult(null);
      setIsResolvingTarget(true);

      try {
        const resolved = await apiService.resolveEditingTextTarget(
          selectedDoc.id,
          selection.selector
        );
        if (seq !== resolveSeqRef.current) return;

        setResolvedTarget(resolved);
        setSelectedSpanIds(resolved.matched_span_ids || []);
        setSelectionBox(resolved.bbox || selection.selectionBox || null);
        setExistingReplacementText(resolved.resolved_text);
        const initFmt = buildInitialFormattingFromTarget(resolved);
        setExistingInitialFormatting(initFmt);
        setExistingFormatting(initFmt);
      } catch (err) {
        if (seq !== resolveSeqRef.current) return;
        setResolvedTarget(null);
        setExistingReplacementText("");
        setExistingFormatting(null);
        setExistingInitialFormatting(null);
        setResolutionError(
          err?.message || "Unable to resolve selected existing PDF text."
        );
      } finally {
        if (seq === resolveSeqRef.current) {
          setIsResolvingTarget(false);
        }
      }
    },
    [selectedDoc]
  );

  function handleQuickSpanSelect(span) {
    if (!span) return;
    handleTextSelectionChange({
      selector: {
        page_number: activePage,
        span_id: span.span_id,
        selection_box: span.bbox,
        expected_original_text: span.text,
      },
      matchedSpans: [span],
      selectionBox: span.bbox,
      selectedText: span.text,
    });
  }

  async function handleApplyExistingTextReplacement() {
    if (
      !selectedDoc ||
      !resolvedTarget ||
      !existingReplacementText.trim() ||
      isReplacingText
    ) {
      return;
    }

    setIsReplacingText(true);
    setReplaceError("");
    try {
      const payload = buildReplaceTextRequestPayload({
        resolvedTarget,
        replacementText: existingReplacementText,
        formatting: existingFormatting,
        initialFormatting: existingInitialFormatting,
        outputFilename: existingOutputFilename,
        allowMarginExpansion,
      });
      const response = await apiService.replaceExistingPdfText(
        selectedDoc.id,
        payload
      );

      // Invalidate cached page text and PNG previews cleanly, then switch workspace to the new PDF
      pushDocumentRevisionSnapshot("Existing text edit");
      pageTextCacheRef.current = {};
      pageImagesCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      revokeAllUrls();
      clearExistingTextSelection();
      setPageText(null);
      setExistingOutputFilename("");

      const nextDoc = response.document || {
        ...selectedDoc,
        id: response.document_id,
        original_filename: response.edited_filename,
        file_size: response.edited_file_size,
        page_count: response.page_count,
      };
      setSelectedDoc(nextDoc);

      const boundedPage = Math.min(activePage, response.page_count || 1);
      setActivePage(boundedPage);

      try {
        const nextMeta = await getEditingDocumentMetadata(nextDoc.id);
        setMetadata(nextMeta);
      } catch (metaErr) {
        setMetaError(
          metaErr?.message || "Replacement succeeded, but reloading new document metadata failed."
        );
      }

      await Promise.allSettled([
        ensurePdfJsBytesLoaded(nextDoc.id, true),
        loadPageTextForExistingMode(nextDoc.id, boundedPage, {
          forceRefresh: true,
        }),
      ]);
      setReplaceResult(response);
    } catch (err) {
      setReplaceError(
        err?.message || "Unable to replace existing PDF text cleanly."
      );
    } finally {
      setIsReplacingText(false);
    }
  }

  async function handleDeleteExistingText() {
    if (!selectedDoc || !resolvedTarget || isReplacingText) {
      return;
    }

    setIsReplacingText(true);
    setReplaceError("");
    try {
      const targetSelector = {
        page_number: resolvedTarget.page_number || activePage,
        span_ids: resolvedTarget.matched_span_ids,
        selection_box: resolvedTarget.bbox,
        expected_original_text: resolvedTarget.resolved_text,
      };
      const payload = {
        replacements: [
          {
            target: targetSelector,
            delete_text: true,
            replacement_text: "",
          },
        ],
        ...(existingOutputFilename?.trim()
          ? { output_filename: existingOutputFilename.trim() }
          : {}),
      };
      const response = await apiService.replaceExistingPdfText(
        selectedDoc.id,
        payload
      );

      pushDocumentRevisionSnapshot("Existing text deletion");
      pageTextCacheRef.current = {};
      pageImagesCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      revokeAllUrls();
      clearExistingTextSelection();
      setPageText(null);
      setExistingOutputFilename("");

      const nextDoc = response.document || {
        ...selectedDoc,
        id: response.document_id,
        original_filename: response.edited_filename,
        file_size: response.edited_file_size,
        page_count: response.page_count,
      };
      setSelectedDoc(nextDoc);

      const boundedPage = Math.min(activePage, response.page_count || 1);
      setActivePage(boundedPage);

      try {
        const nextMeta = await getEditingDocumentMetadata(nextDoc.id);
        setMetadata(nextMeta);
      } catch (metaErr) {
        setMetaError(
          metaErr?.message ||
            "Text deleted, but reloading new document metadata failed."
        );
      }

      await Promise.allSettled([
        ensurePdfJsBytesLoaded(nextDoc.id, true),
        loadPageTextForExistingMode(nextDoc.id, boundedPage, {
          forceRefresh: true,
        }),
      ]);
      setReplaceResult(response);
    } catch (err) {
      setReplaceError(
        err?.message || "Unable to delete selected existing PDF text cleanly."
      );
    } finally {
      setIsReplacingText(false);
    }
  }

  async function handleDownloadReplaced() {
    if (!replaceResult || isDownloadingReplaced) return;
    setReplaceError("");
    setIsDownloadingReplaced(true);
    try {
      await downloadDocument(
        replaceResult.document_id,
        replaceResult.edited_filename
      );
    } catch (err) {
      setReplaceError(err?.message || "Unable to download edited PDF.");
    } finally {
      setIsDownloadingReplaced(false);
    }
  }

  async function runImageMutation(mutationFn) {
    if (!selectedDoc || isMutatingImage) return;
    setIsMutatingImage(true);
    setImageEditError("");
    try {
      const response = await mutationFn(selectedDoc.id);
      pushDocumentRevisionSnapshot("Image edit");
      pageImagesCacheRef.current = {};
      pageTextCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      revokeAllUrls();
      setCropPreviewBox(null);

      const nextDoc = response.document || {
        ...selectedDoc,
        id: response.document_id,
        original_filename: response.edited_filename,
        file_size: response.edited_file_size,
        page_count: response.page_count,
      };
      preserveImageSelectionRef.current = Boolean(response.updated_image);
      setSelectedDoc(nextDoc);

      const boundedPage = Math.min(
        response.affected_page || activePage,
        response.page_count || 1
      );
      setActivePage(boundedPage);

      try {
        const nextMeta = await getEditingDocumentMetadata(nextDoc.id);
        setMetadata(nextMeta);
      } catch (metaErr) {
        setMetaError(
          metaErr?.message || "Image updated, but reloading document metadata failed."
        );
      }

      const [, reloadedImages] = await Promise.all([
        ensurePdfJsBytesLoaded(nextDoc.id, true),
        loadPageImagesForImageMode(nextDoc.id, boundedPage, {
          forceRefresh: true,
        }),
      ]);

      if (response.updated_image?.image_id && reloadedImages?.images) {
        const matched = reloadedImages.images.find(
          (img) => img.image_id === response.updated_image.image_id
        );
        setSelectedImage(matched || response.updated_image);
      } else {
        setSelectedImage(null);
      }
      setImageEditResult(response);
    } catch (err) {
      setImageEditError(
        err?.message || "Unable to complete PDF image editing operation."
      );
    } finally {
      setIsMutatingImage(false);
    }
  }

  function handleImageTransformCommit({ type, image, bbox }) {
    if (!image || !bbox) return;
    if (type === "move") {
      runImageMutation((docId) =>
        apiService.movePdfImage(docId, {
          selector: { page_number: activePage, image_id: image.image_id },
          x: bbox.x,
          y: bbox.y,
        })
      );
    } else if (type === "resize") {
      runImageMutation((docId) =>
        apiService.resizePdfImage(docId, {
          selector: { page_number: activePage, image_id: image.image_id },
          x: bbox.x,
          y: bbox.y,
          width: bbox.width,
          height: bbox.height,
          keep_aspect_ratio: true,
        })
      );
    }
  }

  async function handleDownloadImageEdited() {
    if (!imageEditResult || isDownloadingImageEdited) return;
    setImageEditError("");
    setIsDownloadingImageEdited(true);
    try {
      await downloadDocument(
        imageEditResult.document_id,
        imageEditResult.edited_filename
      );
    } catch (err) {
      setImageEditError(err?.message || "Unable to download edited PDF.");
    } finally {
      setIsDownloadingImageEdited(false);
    }
  }

  async function runPageManagementMutation(mutationFn) {
    if (!selectedDoc || isMutatingPages) return;
    setIsMutatingPages(true);
    setPageEditError("");
    setSplitResult(null);
    try {
      const response = await mutationFn(selectedDoc.id);
      pushDocumentRevisionSnapshot("Page management edit");
      pageImagesCacheRef.current = {};
      pageTextCacheRef.current = {};
      pdfBytesDocIdRef.current = null;
      revokeAllUrls();

      const nextDoc = response.document || {
        ...selectedDoc,
        id: response.document_id,
        original_filename: response.edited_filename,
        file_size: response.edited_file_size,
        page_count: response.page_count,
      };
      setSelectedDoc(nextDoc);

      const boundedPage = Math.max(
        1,
        Math.min(activePage, response.page_count || 1)
      );
      setActivePage(boundedPage);

      try {
        const nextMeta = await getEditingDocumentMetadata(nextDoc.id);
        setMetadata(nextMeta);
      } catch (metaErr) {
        setMetaError(
          metaErr?.message ||
            "Pages updated, but reloading document metadata failed."
        );
      }

      await Promise.allSettled([
        ensurePdfJsBytesLoaded(nextDoc.id, true),
        loadPageInfoForManageMode(nextDoc.id),
        refreshAvailableDocumentsList(),
      ]);
      setPageEditResult(response);
    } catch (err) {
      setPageEditError(
        err?.message || "Unable to complete PDF page management operation."
      );
    } finally {
      setIsMutatingPages(false);
    }
  }

  async function handleSplitDocument(payload) {
    if (!selectedDoc || isMutatingPages) return;
    setIsMutatingPages(true);
    setPageEditError("");
    setPageEditResult(null);
    try {
      const response = await apiService.splitManagedPdfDocument(
        selectedDoc.id,
        payload
      );
      setSplitResult(response);
      await refreshAvailableDocumentsList();
    } catch (err) {
      setPageEditError(err?.message || "Unable to split PDF document.");
    } finally {
      setIsMutatingPages(false);
    }
  }

  async function handleSave() {
    if (!selectedDoc || history.present.length === 0 || isSaving) return;

    setIsSaving(true);
    setSaveError("");
    setSaveResult(null);
    try {
      const payload = buildApplyEditsPayload(
        selectedDoc.id,
        history.present,
        outputFilename
      );
      const response = await applyPdfEdits(payload);
      setSaveResult(response);
    } catch (err) {
      setSaveError(err.message || "Unable to save edited PDF.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDownload() {
    if (!saveResult || isDownloading) return;
    setSaveError("");
    setIsDownloading(true);
    try {
      await downloadDocument(
        saveResult.document_id,
        saveResult.edited_filename
      );
    } catch (err) {
      setSaveError(err.message || "Unable to download edited PDF.");
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="PDF Editing"
        title="Edit PDF"
        description="Place editable text, text boxes, highlights, shapes, and freehand drawings onto PDF pages without altering your original document."
        backTo="/tools"
        icon={<FilePenLine className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Source Document Selection */}
        {(!selectedDoc || showDocPicker) && (
          <div className="mb-6">
            <DocumentSelector
              multiple={false}
              selectedIds={selectedDoc ? [selectedDoc.id] : []}
              onSelectSingle={(doc) => {
                setSelectedDoc(doc);
                loadMetadataForDoc(doc);
              }}
            />
          </div>
        )}

        {selectedDoc && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                {selectedDoc.original_filename}
              </span>
              <span>•</span>
              <span>
                {metadata?.page_count || selectedDoc.page_count}{" "}
                {(metadata?.page_count || selectedDoc.page_count) === 1
                  ? "page"
                  : "pages"}
              </span>
              <span>•</span>
              <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-blue-800">
                Unsaved Overlays: {currentPageOps.length} on page {activePage} (
                {history.present.length} total)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(docRevisionHistory.past.length > 0 ||
                docRevisionHistory.future.length > 0) && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleUndoRevision}
                    disabled={
                      docRevisionHistory.past.length === 0 ||
                      isLoadingMeta ||
                      isReplacingText ||
                      isMutatingImage ||
                      isMutatingPages
                    }
                    title="Revert workspace to previous saved PDF revision"
                  >
                    <Undo2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    Undo Edit
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRedoRevision}
                    disabled={
                      docRevisionHistory.future.length === 0 ||
                      isLoadingMeta ||
                      isReplacingText ||
                      isMutatingImage ||
                      isMutatingPages
                    }
                    title="Reapply undone saved PDF revision"
                  >
                    <Redo2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    Redo Edit
                  </Button>
                </>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowDocPicker((prev) => !prev)}
              >
                {showDocPicker ? "Hide PDF Picker" : "Switch PDF"}
              </Button>
            </div>
          </div>
        )}

        {isLoadingMeta && (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
            <Loader2
              className="h-5 w-5 animate-spin text-blue-600"
              aria-hidden="true"
            />
            <span>Loading PDF page metadata...</span>
          </div>
        )}

        {metaError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <span className="flex items-center gap-2">
              <AlertCircle
                className="h-5 w-5 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              {metaError}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadMetadataForDoc(selectedDoc)}
            >
              Retry
            </Button>
          </div>
        )}

        {selectedDoc && metadata && currentPageMeta && (
          <>
            {/* Workspace Editing Mode Switcher */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
              <div
                role="tablist"
                aria-label="PDF editor modes"
                onKeyDown={(e) => {
                  const modes = [
                    "overlay",
                    "existing_text",
                    "image_edit",
                    "manage_pages",
                  ];
                  const idx = modes.indexOf(editorMode);
                  if (idx < 0) return;
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setEditorMode(modes[(idx + 1) % modes.length]);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setEditorMode(modes[(idx - 1 + modes.length) % modes.length]);
                  }
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorMode === "overlay"}
                  onClick={() => setEditorMode("overlay")}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
                    editorMode === "overlay"
                      ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Overlays &amp; Drawings</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorMode === "existing_text"}
                  onClick={() => setEditorMode("existing_text")}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
                    editorMode === "existing_text"
                      ? "border-violet-600 bg-violet-600 text-white shadow-xs"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Type className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit Existing Text</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorMode === "image_edit"}
                  onClick={() => setEditorMode("image_edit")}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
                    editorMode === "image_edit"
                      ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit Images</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorMode === "manage_pages"}
                  onClick={() => setEditorMode("manage_pages")}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
                    editorMode === "manage_pages"
                      ? "border-amber-600 bg-amber-600 text-white shadow-xs"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manage Pages</span>
                </button>
              </div>

              <span className="text-xs text-slate-500">
                {editorMode === "existing_text"
                  ? "Select actual PDF text via PDF.js to redact and replace cleanly."
                  : editorMode === "image_edit"
                  ? "Add, select, move, resize, crop, rotate, replace, or delete PDF images."
                  : editorMode === "manage_pages"
                  ? "Insert, delete, reorder, rotate, duplicate, extract, split, and merge PDF pages."
                  : "Overlay new annotations, text, and drawings without altering underlying PDF text."}
              </span>
            </div>

            {editorMode === "overlay" && (
              <>
                {/* Overlay Mode Notice */}
                <div className="mb-4 flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs text-blue-900">
                  <Info
                    className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
                    aria-hidden="true"
                  />
                  <span>
                    The editor overlays new text, highlights, shapes, and strokes
                    onto existing PDF pages (saved PDF background vs. dashed
                    unsaved overlays) and does not reflow existing PDF paragraphs.
                  </span>
                </div>

                {/* Editing Toolbar */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3">
                  <div
                    role="toolbar"
                    aria-label="PDF editing tools"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {EDITOR_TOOLS.map((tool) => {
                      const Icon = tool.icon;
                      const isActive = activeTool === tool.id;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setActiveTool(tool.id)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                            isActive
                              ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{tool.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={history.past.length === 0}
                      aria-label="Undo"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRedo}
                      disabled={history.future.length === 0}
                      aria-label="Redo"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Redo</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteSelected}
                      disabled={!selectedId}
                      aria-label="Delete selected overlay"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearCurrentPage}
                      disabled={currentPageOps.length === 0}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Clear Page</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Main Workspace: Manage Pages OR 3-Column Visual Canvas */}
            {editorMode === "manage_pages" ? (
              <PageManagementWorkspace
                selectedDoc={selectedDoc}
                pdfBytes={pdfJsBytes}
                isLoadingPdfBytes={isLoadingPdfJsBytes}
                pageInfoData={pageInfoData}
                isLoadingPageInfo={isLoadingPageInfo}
                pageInfoError={pageInfoError}
                onReloadPageInfo={() => loadPageInfoForManageMode(selectedDoc.id)}
                availableDocuments={availableDocuments}
                activePage={activePage}
                onJumpToPage={(pageNum) => {
                  setActivePage(pageNum);
                  setEditorMode("overlay");
                }}
                onInsertBlank={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.insertBlankPdfPages(docId, payload)
                  )
                }
                onInsertFromPdf={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.insertPagesFromAnotherPdf(docId, payload)
                  )
                }
                onDeletePages={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.deleteManagedPdfPages(docId, payload)
                  )
                }
                onReorderPages={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.reorderManagedPdfPages(docId, payload)
                  )
                }
                onRotatePages={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.rotateManagedPdfPages(docId, payload)
                  )
                }
                onDuplicatePages={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.duplicateManagedPdfPages(docId, payload)
                  )
                }
                onExtractPages={(payload) =>
                  runPageManagementMutation((docId) =>
                    apiService.extractManagedPdfPages(docId, payload)
                  )
                }
                onSplitDocument={handleSplitDocument}
                onMergeDocuments={(payload) =>
                  runPageManagementMutation(() =>
                    apiService.mergeManagedPdfDocuments(payload)
                  )
                }
                onOpenDocument={(docItem) => {
                  setSelectedDoc(docItem);
                  setActivePage(1);
                  loadMetadataForDoc(docItem);
                }}
                onDownloadDocument={(docId, fname) =>
                  downloadDocument(docId, fname)
                }
                isMutatingPages={isMutatingPages}
                pageEditError={pageEditError}
                pageEditResult={pageEditResult}
                splitResult={splitResult}
              />
            ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left Rail: Page Thumbnails */}
              <aside className="rounded-2xl border border-slate-200 bg-slate-50/50 p-3 lg:col-span-2">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Pages ({metadata.page_count})
                  </span>
                </div>
                <div className="flex max-h-[540px] gap-2 overflow-x-auto lg:flex-col lg:overflow-y-auto">
                  {metadata.pages.map((p) => {
                    const isCurrent = p.page_number === activePage;
                    const thumbUrl = thumbnailUrls[p.page_number];
                    const pageOpCount = history.present.filter(
                      (op) => op.page_number === p.page_number
                    ).length;

                    return (
                      <button
                        key={p.page_number}
                        type="button"
                        onClick={() => {
                          setActivePage(p.page_number);
                          setSelectedId(null);
                        }}
                        className={`flex shrink-0 flex-col items-center rounded-xl border p-2 transition-all ${
                          isCurrent
                            ? "border-blue-600 bg-blue-50/80 ring-1 ring-blue-600"
                            : "border-slate-200 bg-white hover:border-blue-300"
                        }`}
                      >
                        <div className="flex h-20 w-16 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-100">
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={`Thumbnail page ${p.page_number}`}
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <span className="text-xs font-semibold text-slate-400">
                              {p.page_number}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-700">
                          <span>Page {p.page_number}</span>
                          {pageOpCount > 0 && (
                            <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-bold text-white">
                              {pageOpCount}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Center Stage: Preview + Overlay Canvas */}
              <div className="flex flex-col gap-3 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={activePage <= 1}
                      onClick={() => {
                        setActivePage((p) => Math.max(1, p - 1));
                        setSelectedId(null);
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="px-2 text-xs font-semibold text-slate-800">
                      Page {activePage} of {metadata.page_count}
                    </span>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={activePage >= metadata.page_count}
                      onClick={() => {
                        setActivePage((p) =>
                          Math.min(metadata.page_count, p + 1)
                        );
                        setSelectedId(null);
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Zoom out"
                      disabled={zoom <= 0.5}
                      onClick={() =>
                        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span
                      data-testid="zoom-level"
                      className="min-w-[44px] text-center text-xs font-semibold text-slate-800"
                    >
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      aria-label="Zoom in"
                      disabled={zoom >= 2.0}
                      onClick={() =>
                        setZoom((z) => Math.min(2.0, Number((z + 0.25).toFixed(2))))
                      }
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1.0)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Maximize2 className="h-3 w-3" aria-hidden="true" />
                      <span>Fit</span>
                    </button>
                    {editorMode === "overlay" && (
                      <button
                        type="button"
                        onClick={async () => {
                          const next = !usePdfJsPreview;
                          setUsePdfJsPreview(next);
                          if (next && !pdfJsBytes && selectedDoc) {
                            await ensurePdfJsBytesLoaded(selectedDoc.id);
                          }
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                          usePdfJsPreview
                            ? "border-blue-600 bg-blue-50 text-blue-700"
                            : "border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <span>
                          {usePdfJsPreview ? "PDF.js Text View" : "Standard View"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {editorMode === "existing_text" ||
                editorMode === "image_edit" ||
                usePdfJsPreview ? (
                  isLoadingPdfJsBytes ? (
                    <div className="flex min-h-[360px] flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-100/80 text-sm text-slate-600">
                      <Loader2
                        className="h-5 w-5 animate-spin text-blue-600"
                        aria-hidden="true"
                      />
                      <span>Loading PDF.js document view...</span>
                    </div>
                  ) : pdfJsLoadError ? (
                    <div
                      role="alert"
                      className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700"
                    >
                      <AlertCircle className="h-5 w-5" aria-hidden="true" />
                      <span>{pdfJsLoadError}</span>
                    </div>
                  ) : (
                    <PdfJsPageRenderer
                      pdfBytes={pdfJsBytes}
                      pageNumber={activePage}
                      zoom={zoom}
                      showControls={false}
                      enableTextLayer
                      interactiveTextMode={editorMode === "existing_text"}
                      extractedSpans={extractedSpans}
                      selectedSpanIds={selectedSpanIds}
                      selectionBox={selectionBox}
                      replacementPreview={
                        resolvedTarget && existingFormatting
                          ? {
                              visible: showClientPreview,
                              text: existingReplacementText,
                              ...existingFormatting,
                            }
                          : null
                      }
                      onTextSelectionChange={handleTextSelectionChange}
                      onTextSelectionError={(msg) => setResolutionError(msg)}
                      interactiveImageMode={editorMode === "image_edit"}
                      extractedImages={pageImages?.images || []}
                      selectedImageId={selectedImage?.image_id || null}
                      cropPreviewBox={cropPreviewBox}
                      onSelectImage={setSelectedImage}
                      onImageTransformCommit={handleImageTransformCommit}
                    />
                  )
                ) : (
                  <PdfEditorCanvas
                    pageMeta={currentPageMeta}
                    previewUrl={previewUrls[activePage] || ""}
                    isLoadingPreview={loadingPreviewPage === activePage}
                    previewError={previewError}
                    onRetryPreview={() =>
                      fetchPreviewForPage(selectedDoc.id, activePage)
                    }
                    zoom={zoom}
                    activeTool={activeTool}
                    toolStyle={toolStyle}
                    operations={currentPageOps}
                    selectedId={selectedId}
                    onSelectOperation={setSelectedId}
                    onAddOperation={handleAddOperation}
                    onUpdateOperation={handleUpdateOperation}
                    onUpdateOperationTransient={handleUpdateOperationTransient}
                  />
                )}
              </div>

              {/* Right Inspector: Mode-Specific Existing-Text Editor OR Overlay Style & Save */}
              {editorMode === "existing_text" ? (
                <ExistingTextEditPanel
                  activePage={activePage}
                  pageText={pageText}
                  extractedSpans={extractedSpans}
                  isLoadingPageText={isLoadingPageText}
                  pageTextError={pageTextError}
                  onReloadPageText={() =>
                    loadPageTextForExistingMode(selectedDoc.id, activePage, {
                      forceRefresh: true,
                    })
                  }
                  isResolvingTarget={isResolvingTarget}
                  resolutionError={resolutionError}
                  resolvedTarget={resolvedTarget}
                  onSelectSpanQuick={handleQuickSpanSelect}
                  onClearSelection={clearExistingTextSelection}
                  replacementText={existingReplacementText}
                  onReplacementTextChange={setExistingReplacementText}
                  formatting={existingFormatting}
                  initialFormatting={existingInitialFormatting}
                  onFormattingChange={(patch) =>
                    setExistingFormatting((prev) =>
                      prev ? { ...prev, ...patch } : prev
                    )
                  }
                  onResetFormatting={() => {
                    if (existingInitialFormatting) {
                      setExistingFormatting({ ...existingInitialFormatting });
                    }
                  }}
                  showClientPreview={showClientPreview}
                  onToggleClientPreview={setShowClientPreview}
                  allowMarginExpansion={allowMarginExpansion}
                  onToggleAllowMarginExpansion={setAllowMarginExpansion}
                  outputFilename={existingOutputFilename}
                  onOutputFilenameChange={setExistingOutputFilename}
                  fontOptions={fontOptions}
                  fontCapabilities={fontCapabilities}
                  isReplacing={isReplacingText}
                  replaceError={replaceError}
                  replaceResult={replaceResult}
                  onApplyReplacement={handleApplyExistingTextReplacement}
                  onDeleteExistingText={handleDeleteExistingText}
                  onDownloadReplaced={handleDownloadReplaced}
                  isDownloadingReplaced={isDownloadingReplaced}
                />
              ) : editorMode === "image_edit" ? (
                <ImageEditPanel
                  activePage={activePage}
                  pageImages={pageImages}
                  isLoadingImages={isLoadingImages}
                  pageImagesError={pageImagesError}
                  onReloadPageImages={() =>
                    loadPageImagesForImageMode(selectedDoc.id, activePage, {
                      forceRefresh: true,
                    })
                  }
                  selectedImage={selectedImage}
                  imagePreviewUrl={imagePreviewUrl}
                  isLoadingPreview={isLoadingImagePreview}
                  onSelectImage={setSelectedImage}
                  onClearSelection={() => {
                    setSelectedImage(null);
                    setCropPreviewBox(null);
                  }}
                  onAddImage={(params) =>
                    runImageMutation((docId) =>
                      apiService.addPdfImage(docId, params)
                    )
                  }
                  onMoveImage={(payload) =>
                    runImageMutation((docId) =>
                      apiService.movePdfImage(docId, payload)
                    )
                  }
                  onResizeImage={(payload) =>
                    runImageMutation((docId) =>
                      apiService.resizePdfImage(docId, payload)
                    )
                  }
                  onCropImage={(payload) =>
                    runImageMutation((docId) =>
                      apiService.cropPdfImage(docId, payload)
                    )
                  }
                  cropPreviewBox={cropPreviewBox}
                  onCropPreviewChange={setCropPreviewBox}
                  onRotateImage={(payload) =>
                    runImageMutation((docId) =>
                      apiService.rotatePdfImage(docId, payload)
                    )
                  }
                  onReplaceImage={(params) =>
                    runImageMutation((docId) =>
                      apiService.replacePdfImage(docId, params)
                    )
                  }
                  onDeleteImage={(payload) =>
                    runImageMutation((docId) =>
                      apiService.deletePdfImage(docId, payload)
                    )
                  }
                  isMutatingImage={isMutatingImage}
                  imageEditError={imageEditError}
                  imageEditResult={imageEditResult}
                  onDownloadEdited={handleDownloadImageEdited}
                  isDownloadingEdited={isDownloadingImageEdited}
                />
              ) : (
                <aside className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {selectedOp
                      ? `Selected: ${selectedOp.type.toUpperCase()}`
                      : `Tool Settings (${
                          EDITOR_TOOLS.find((t) => t.id === activeTool)?.label ||
                          activeTool
                        })`}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {selectedOp
                      ? "Adjust selected overlay properties or drag on the page."
                      : "Configure defaults before placing or drawing on the page."}
                  </p>
                </div>

                {(activeTool === "text" ||
                  activeTool === "textbox" ||
                  selectedOp?.type === "text" ||
                  selectedOp?.type === "textbox") && (
                  <div className="space-y-3 border-t border-slate-100 pt-4">
                    <div>
                      <label
                        htmlFor="editor-text-content"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Text Content
                      </label>
                      <textarea
                        id="editor-text-content"
                        rows={2}
                        maxLength={2000}
                        value={
                          selectedOp?.type === "text" ||
                          selectedOp?.type === "textbox"
                            ? selectedOp.text
                            : toolStyle.text
                        }
                        onChange={(e) => {
                          if (
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                          ) {
                            updateSelectedOpField({ text: e.target.value });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              text: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="editor-font-family"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Font Family
                      </label>
                      <select
                        id="editor-font-family"
                        value={
                          selectedOp?.type === "text" ||
                          selectedOp?.type === "textbox"
                            ? selectedOp.font_family || DEFAULT_FONT_FAMILY
                            : toolStyle.fontFamily
                        }
                        onChange={(e) => {
                          if (
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                          ) {
                            updateSelectedOpField({
                              font_family: e.target.value,
                            });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              fontFamily: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        {fontOptions.map((font) => (
                          <option key={font.family_id} value={font.family_id}>
                            {font.display_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="editor-font-size"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Font Size (pt)
                        </label>
                        <input
                          id="editor-font-size"
                          type="number"
                          min={6}
                          max={144}
                          value={
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                              ? selectedOp.font_size
                              : toolStyle.fontSize
                          }
                          onChange={(e) => {
                            const size = Math.min(
                              144,
                              Math.max(6, Number(e.target.value) || 12)
                            );
                            if (
                              selectedOp?.type === "text" ||
                              selectedOp?.type === "textbox"
                            ) {
                              updateSelectedOpField({ font_size: size });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                fontSize: size,
                              }));
                            }
                          }}
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="editor-line-spacing"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Line Spacing
                        </label>
                        <input
                          id="editor-line-spacing"
                          type="number"
                          min={0.8}
                          max={3.0}
                          step={0.05}
                          value={
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                              ? selectedOp.line_spacing ?? 1.25
                              : toolStyle.lineSpacing
                          }
                          onChange={(e) => {
                            const spacing = Math.min(
                              3.0,
                              Math.max(0.8, Number(e.target.value) || 1.25)
                            );
                            if (
                              selectedOp?.type === "text" ||
                              selectedOp?.type === "textbox"
                            ) {
                              updateSelectedOpField({ line_spacing: spacing });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                lineSpacing: spacing,
                              }));
                            }
                          }}
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-slate-700">
                        Formatting
                      </span>
                      <div className="mt-1 flex items-center gap-1.5">
                        {[
                          { key: "bold", label: "Bold", icon: Bold },
                          { key: "italic", label: "Italic", icon: Italic },
                          {
                            key: "underline",
                            label: "Underline",
                            icon: Underline,
                          },
                        ].map((fmt) => {
                          const Icon = fmt.icon;
                          const isActive =
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                              ? Boolean(selectedOp[fmt.key])
                              : Boolean(toolStyle[fmt.key]);
                          return (
                            <button
                              key={fmt.key}
                              type="button"
                              aria-label={fmt.label}
                              aria-pressed={isActive}
                              onClick={() => {
                                if (
                                  selectedOp?.type === "text" ||
                                  selectedOp?.type === "textbox"
                                ) {
                                  updateSelectedOpField({
                                    [fmt.key]: !selectedOp[fmt.key],
                                  });
                                } else {
                                  setToolStyle((prev) => ({
                                    ...prev,
                                    [fmt.key]: !prev[fmt.key],
                                  }));
                                }
                              }}
                              className={`rounded-lg border p-2 transition-colors ${
                                isActive
                                  ? "border-blue-600 bg-blue-50 text-blue-700"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="editor-text-align"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Text Alignment
                      </label>
                      <select
                        id="editor-text-align"
                        value={
                          selectedOp?.type === "text" ||
                          selectedOp?.type === "textbox"
                            ? selectedOp.align || "left"
                            : toolStyle.align
                        }
                        onChange={(e) => {
                          if (
                            selectedOp?.type === "text" ||
                            selectedOp?.type === "textbox"
                          ) {
                            updateSelectedOpField({ align: e.target.value });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              align: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                        {(activeTool === "textbox" ||
                          selectedOp?.type === "textbox") && (
                          <option value="justify">Justify</option>
                        )}
                      </select>
                    </div>
                  </div>
                )}

                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="editor-primary-color"
                        className="block text-xs font-medium text-slate-700"
                      >
                        {activeTool === "highlight" ||
                        selectedOp?.type === "highlight"
                          ? "Highlight Color"
                          : "Color"}
                      </label>
                      <input
                        id="editor-primary-color"
                        type="color"
                        value={
                          selectedOp
                            ? selectedOp.color
                            : activeTool === "highlight"
                              ? toolStyle.highlightColor
                              : toolStyle.color
                        }
                        onChange={(e) => {
                          if (selectedOp) {
                            updateSelectedOpField({ color: e.target.value });
                          } else if (activeTool === "highlight") {
                            setToolStyle((prev) => ({
                              ...prev,
                              highlightColor: e.target.value,
                            }));
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              color: e.target.value,
                            }));
                          }
                        }}
                        className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-slate-200 p-1"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="editor-opacity"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Opacity (
                        {Math.round(
                          (selectedOp ? selectedOp.opacity : toolStyle.opacity) *
                            100
                        )}
                        %)
                      </label>
                      <input
                        id="editor-opacity"
                        type="range"
                        min={0.1}
                        max={1.0}
                        step={0.05}
                        value={
                          selectedOp ? selectedOp.opacity : toolStyle.opacity
                        }
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (selectedOp) {
                            updateSelectedOpField({ opacity: val });
                          } else {
                            setToolStyle((prev) => ({ ...prev, opacity: val }));
                          }
                        }}
                        className="mt-3 w-full accent-blue-600"
                      />
                    </div>
                  </div>

                  {(activeTool === "rect" ||
                    activeTool === "circle" ||
                    activeTool === "line" ||
                    activeTool === "freehand" ||
                    selectedOp?.type === "rect" ||
                    selectedOp?.type === "circle" ||
                    selectedOp?.type === "line" ||
                    selectedOp?.type === "freehand") && (
                    <div>
                      <label
                        htmlFor="editor-stroke-width"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Stroke Width (pt)
                      </label>
                      <input
                        id="editor-stroke-width"
                        type="number"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={
                          selectedOp?.stroke_width ?? toolStyle.strokeWidth
                        }
                        onChange={(e) => {
                          const sw = Math.min(
                            30,
                            Math.max(0.5, Number(e.target.value) || 2)
                          );
                          if (selectedOp && "stroke_width" in selectedOp) {
                            updateSelectedOpField({ stroke_width: sw });
                          } else {
                            setToolStyle((prev) => ({
                              ...prev,
                              strokeWidth: sw,
                            }));
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  )}

                  {(activeTool === "rect" ||
                    activeTool === "circle" ||
                    activeTool === "textbox" ||
                    selectedOp?.type === "rect" ||
                    selectedOp?.type === "circle" ||
                    selectedOp?.type === "textbox") && (
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={
                            selectedOp
                              ? Boolean(selectedOp.fill_color)
                              : toolStyle.useFill
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            if (selectedOp) {
                              updateSelectedOpField({
                                fill_color: checked
                                  ? toolStyle.fillColor
                                  : null,
                              });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                useFill: checked,
                              }));
                            }
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span>Fill Background</span>
                      </label>
                      {(selectedOp
                        ? Boolean(selectedOp.fill_color)
                        : toolStyle.useFill) && (
                        <input
                          type="color"
                          aria-label="Fill background color"
                          value={
                            selectedOp?.fill_color || toolStyle.fillColor
                          }
                          onChange={(e) => {
                            if (selectedOp) {
                              updateSelectedOpField({
                                fill_color: e.target.value,
                              });
                            } else {
                              setToolStyle((prev) => ({
                                ...prev,
                                fillColor: e.target.value,
                              }));
                            }
                          }}
                          className="h-8 w-full cursor-pointer rounded-lg border border-slate-200 p-0.5"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Output Filename & Save */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div>
                    <label
                      htmlFor="editor-output-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Output Filename (Optional)
                    </label>
                    <input
                      id="editor-output-name"
                      type="text"
                      maxLength={200}
                      value={outputFilename}
                      onChange={(e) => setOutputFilename(e.target.value)}
                      placeholder="Leave blank for _edited.pdf"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={handleSave}
                    disabled={history.present.length === 0 || isSaving}
                    className="w-full"
                  >
                    {isSaving ? (
                      <>
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Saving Edited PDF...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" aria-hidden="true" />
                        <span>Save Edited PDF</span>
                      </>
                    )}
                  </Button>
                </div>
              </aside>
              )}
            </div>
            )}
          </>
        )}

        {saveError && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{saveError}</span>
          </div>
        )}

        {saveResult && (
          <div
            role="status"
            className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="h-5 w-5 text-emerald-600"
                  aria-hidden="true"
                />
                <h3 className="text-base font-bold text-slate-900">
                  Edited PDF Saved
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                {saveResult.operations_applied}{" "}
                {saveResult.operations_applied === 1
                  ? "operation"
                  : "operations"}{" "}
                applied
              </span>
            </div>

            <p className="mt-2 text-sm text-slate-700">{saveResult.message}</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Output Filename</p>
                <p
                  className="mt-1 truncate text-sm font-bold text-slate-900"
                  title={saveResult.edited_filename}
                >
                  {saveResult.edited_filename}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">Page Count</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {saveResult.page_count}{" "}
                  {saveResult.page_count === 1 ? "page" : "pages"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <p className="text-xs text-slate-500">File Size</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatFileSize(saveResult.edited_file_size)}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleDownload}
                disabled={isDownloading}
              >
                {isDownloading ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isDownloading ? "Downloading..." : "Download PDF"}</span>
              </Button>
              <Button to="/documents" variant="outline" size="md">
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Go to My Documents</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
