import axios from "axios";

export function resolveApiBaseUrl(env = import.meta.env) {
  const configured =
    typeof env?.VITE_API_BASE_URL === "string"
      ? env.VITE_API_BASE_URL.trim().replace(/\/+$/, "")
      : "";
  if (configured) {
    return configured;
  }
  if (env?.PROD) {
    return "/api/v1";
  }
  return "http://localhost:8000/api/v1";
}

const API_BASE_URL = resolveApiBaseUrl();

let unauthorizedHandler = null;

/**
 * Registers a callback invoked when an authenticated API call returns HTTP 401.
 */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

/**
 * Reusable Axios instance configured for DocuMate AI backend communication.
 * Uses HttpOnly, SameSite cookies (withCredentials: true) instead of persistent localStorage tokens.
 */
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

function formatErrorMessage(status, data) {
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    const firstError = data.errors[0];
    if (firstError?.msg) {
      return firstError.msg.replace(/^Value error,\s*/i, "");
    }
  }
  return (
    data?.detail ||
    data?.message ||
    `Request failed with status code ${status}.`
  );
}

// Response interceptor: normalizes API/network errors and handles expired/invalid sessions (401)
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (!error.response) {
      return Promise.reject({
        status: null,
        message: "Network error: Unable to reach DocuMate AI backend.",
        isNetworkError: true,
        originalError: error,
      });
    }

    const { status, data } = error.response;
    const requestUrl = error.config?.url || "";
    const isAuthProbeOrAttempt =
      requestUrl.includes("/auth/login") ||
      requestUrl.includes("/auth/register") ||
      requestUrl.includes("/auth/me");

    if (status === 401 && !isAuthProbeOrAttempt && unauthorizedHandler) {
      unauthorizedHandler();
    }

    return Promise.reject({
      status,
      message: formatErrorMessage(status, data),
      data,
      isNetworkError: false,
      originalError: error,
    });
  }
);

/**
 * Checks backend API and database health via GET /api/v1/health.
 */
export async function fetchHealthStatus() {
  const response = await apiClient.get("/health");
  return response.data;
}

export async function registerUser(payload) {
  const response = await apiClient.post("/auth/register", payload);
  return response.data;
}

export async function loginUser(payload) {
  const response = await apiClient.post("/auth/login", payload);
  return response.data;
}

export async function logoutUser() {
  const response = await apiClient.post("/auth/logout");
  return response.data;
}

export async function getCurrentUser() {
  const response = await apiClient.get("/auth/me");
  return response.data;
}

export async function updateUserProfile(payload) {
  const response = await apiClient.put("/users/me", payload);
  return response.data;
}

export async function requestPasswordReset(email) {
  const response = await apiClient.post("/auth/forgot-password", { email });
  return response.data;
}

export async function confirmPasswordReset(payload) {
  const response = await apiClient.post("/auth/reset-password", payload);
  return response.data;
}

export async function uploadSinglePdf(file, onUploadProgress) {
  const formData = new FormData();
  formData.append("file", file);

  const response = await apiClient.post("/documents/upload", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60000,
    onUploadProgress: (progressEvent) => {
      if (onUploadProgress && progressEvent.total) {
        const percent = Math.round(
          (progressEvent.loaded * 100) / progressEvent.total
        );
        onUploadProgress(percent);
      }
    },
  });
  return response.data;
}

export async function uploadMultiplePdfs(files, onUploadProgress) {
  const formData = new FormData();
  files.forEach((file) => {
    formData.append("files", file);
  });

  const response = await apiClient.post("/documents/upload/multiple", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 120000,
    onUploadProgress: (progressEvent) => {
      if (onUploadProgress && progressEvent.total) {
        const percent = Math.round(
          (progressEvent.loaded * 100) / progressEvent.total
        );
        onUploadProgress(percent);
      }
    },
  });
  return response.data;
}

export async function listDocuments({
  page = 1,
  pageSize = 10,
  search,
  fileType,
  origin,
  favoritesOnly,
  folderId,
  rootOnly,
  dateFrom,
  dateTo,
  sortBy,
  sortOrder,
} = {}) {
  const params = { page, page_size: pageSize };
  if (search && search.trim()) params.search = search.trim();
  if (fileType && fileType !== "all") params.file_type = fileType;
  if (origin && origin !== "all") params.origin = origin;
  if (favoritesOnly) params.favorites_only = true;
  if (rootOnly) params.root_only = true;
  else if (folderId) params.folder_id = folderId;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  if (sortBy) params.sort_by = sortBy;
  if (sortOrder) params.sort_order = sortOrder;

  const response = await apiClient.get("/documents/", { params });
  return response.data;
}

export async function updateDocument(documentId, payload) {
  const response = await apiClient.patch(`/documents/${documentId}`, payload);
  return response.data;
}

export async function favoriteDocument(documentId) {
  const response = await apiClient.post(`/documents/${documentId}/favorite`);
  return response.data;
}

export async function unfavoriteDocument(documentId) {
  const response = await apiClient.delete(`/documents/${documentId}/favorite`);
  return response.data;
}

export async function getDocumentDetails(documentId) {
  const response = await apiClient.get(`/documents/${documentId}`);
  return response.data;
}

export async function downloadDocument(documentId, filename) {
  const response = await apiClient.get(`/documents/${documentId}/download`, {
    responseType: "blob",
    timeout: 60000,
  });

  const mimeType =
    response.headers?.["content-type"] || "application/octet-stream";
  const blob = new Blob([response.data], { type: mimeType });
  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.setAttribute("download", filename || "document.pdf");
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}

export async function deleteDocument(documentId) {
  const response = await apiClient.delete(`/documents/${documentId}`);
  return response.data;
}

export async function mergePdfs(payload) {
  const response = await apiClient.post("/organization/merge", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function splitPdf(payload) {
  const response = await apiClient.post("/organization/split", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function organizePdf(payload) {
  const response = await apiClient.post("/organization/organize", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function rotatePdf(payload) {
  const response = await apiClient.post("/organization/rotate", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function extractPdfPages(payload) {
  const response = await apiClient.post("/organization/extract", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function removePdfPages(payload) {
  const response = await apiClient.post("/organization/remove-pages", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function addPdfPageNumbers(payload) {
  const response = await apiClient.post("/organization/page-numbers", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function compressPdf(payload) {
  const response = await apiClient.post("/compression/compress", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function getConversionCapabilities() {
  const response = await apiClient.get("/conversion/capabilities");
  return response.data;
}

export async function convertDocument(payload) {
  const response = await apiClient.post("/conversion/convert", payload, {
    timeout: 120000,
  });
  return response.data;
}

export async function convertUploadedToPdf(
  { conversionType, files, outputFilename },
  onUploadProgress
) {
  const formData = new FormData();
  formData.append("conversion_type", conversionType);
  if (outputFilename && outputFilename.trim()) {
    formData.append("output_filename", outputFilename.trim());
  }
  files.forEach((file) => {
    formData.append("files", file);
  });

  const response = await apiClient.post("/conversion/to-pdf", formData, {
    timeout: 120000,
    onUploadProgress: (progressEvent) => {
      if (onUploadProgress && progressEvent.total) {
        const pct = Math.round((progressEvent.loaded * 100) / progressEvent.total);
        onUploadProgress(pct);
      }
    },
  });
  return response.data;
}

export async function addPdfWatermark(formData) {
  const response = await apiClient.post("/editing/watermark", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60000,
  });
  return response.data;
}

export async function getEditingDocumentMetadata(documentId) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/metadata`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function getEditingPagePreview(
  documentId,
  { pageNumber = 1, dpi = 150 } = {}
) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/pages/${pageNumber}/preview`,
    {
      params: { dpi },
      responseType: "blob",
      timeout: 30000,
    }
  );
  return response.data;
}

export async function applyPdfEdits(payload) {
  const response = await apiClient.post("/editing/apply", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function getEditingFonts() {
  const response = await apiClient.get("/editing/fonts", {
    timeout: 15000,
  });
  return response.data;
}

export async function getDocumentPdfBytes(documentId) {
  const response = await apiClient.get(`/documents/${documentId}/download`, {
    responseType: "arraybuffer",
    timeout: 60000,
  });
  return response.data;
}

export async function getEditingPageText(
  documentId,
  { pageNumber = 1, includeChars = false } = {}
) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/pages/${pageNumber}/text`,
    {
      params: { include_chars: includeChars },
      timeout: 30000,
    }
  );
  return response.data;
}

export async function resolveEditingTextTarget(documentId, selector) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/text/resolve`,
    selector,
    { timeout: 30000 }
  );
  return response.data;
}

export async function replaceExistingPdfText(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/text/replace`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function getEditingPageImages(documentId, { pageNumber = 1 } = {}) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/pages/${pageNumber}/images`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function getEditingImagePreviewBlob(documentId, pageNumber, imageId) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/pages/${pageNumber}/images/${encodeURIComponent(
      imageId
    )}/content`,
    {
      responseType: "blob",
      timeout: 30000,
    }
  );
  return response.data;
}

export async function resolveEditingImageTarget(documentId, selector) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/resolve`,
    selector,
    { timeout: 30000 }
  );
  return response.data;
}

export async function addPdfImage(
  documentId,
  {
    file,
    pageNumber = 1,
    x = 0.1,
    y = 0.1,
    width = 0.3,
    height = 0.25,
    opacity = 1.0,
    rotation = 0.0,
    keepAspectRatio = true,
    outputFilename = "",
  }
) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("page_number", String(pageNumber));
  formData.append("x", String(x));
  formData.append("y", String(y));
  formData.append("width", String(width));
  formData.append("height", String(height));
  formData.append("opacity", String(opacity));
  formData.append("rotation", String(rotation));
  formData.append("keep_aspect_ratio", keepAspectRatio ? "true" : "false");
  if (outputFilename && outputFilename.trim()) {
    formData.append("output_filename", outputFilename.trim());
  }

  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/add`,
    formData,
    {
      headers: { "Content-Type": undefined },
      timeout: 60000,
    }
  );
  return response.data;
}

export async function movePdfImage(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/move`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function resizePdfImage(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/resize`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function cropPdfImage(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/crop`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function rotatePdfImage(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/rotate`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function replacePdfImage(
  documentId,
  {
    file,
    selector,
    replaceAllShared = false,
    keepAspectRatio = true,
    outputFilename = "",
  }
) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("selector_json", JSON.stringify(selector));
  formData.append("replace_all_shared", replaceAllShared ? "true" : "false");
  formData.append("keep_aspect_ratio", keepAspectRatio ? "true" : "false");
  if (outputFilename && outputFilename.trim()) {
    formData.append("output_filename", outputFilename.trim());
  }

  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/replace`,
    formData,
    {
      headers: { "Content-Type": undefined },
      timeout: 60000,
    }
  );
  return response.data;
}

export async function deletePdfImage(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/images/delete`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function getPageManagementInfo(documentId) {
  const response = await apiClient.get(
    `/editing/documents/${documentId}/pages/info`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function insertBlankPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/insert-blank`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function insertPagesFromAnotherPdf(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/insert-from-pdf`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function deleteManagedPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/delete`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function reorderManagedPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/reorder`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function rotateManagedPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/rotate`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function duplicateManagedPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/duplicate`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function extractManagedPdfPages(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/extract`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function splitManagedPdfDocument(documentId, payload) {
  const response = await apiClient.post(
    `/editing/documents/${documentId}/pages/split`,
    payload,
    { timeout: 120000 }
  );
  return response.data;
}

export async function mergeManagedPdfDocuments(payload) {
  const response = await apiClient.post(`/editing/pages/merge`, payload, {
    timeout: 120000,
  });
  return response.data;
}

export async function protectPdf(payload) {
  const response = await apiClient.post("/security/protect", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function unlockPdf(formData) {
  const response = await apiClient.post("/security/unlock", formData, {
    headers: { "Content-Type": undefined },
    timeout: 60000,
  });
  return response.data;
}

export async function getPdfSecurityMetadata(documentId) {
  const response = await apiClient.get(
    `/security/documents/${documentId}/metadata`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function updatePdfSecurityMetadata(documentId, payload) {
  const response = await apiClient.post(
    `/security/documents/${documentId}/metadata`,
    payload,
    { timeout: 60000 }
  );
  return response.data;
}

export async function redactPdf(payload) {
  const response = await apiClient.post("/security/redact", payload, {
    timeout: 60000,
  });
  return response.data;
}

export async function signPdf(formData) {
  const response = await apiClient.post("/security/sign", formData, {
    headers: { "Content-Type": undefined },
    timeout: 60000,
  });
  return response.data;
}

export async function getPdfSignatures(documentId) {
  const response = await apiClient.get(
    `/security/documents/${documentId}/signatures`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function verifyPdfSignatures(documentId) {
  const response = await apiClient.post(
    "/security/verify",
    { document_id: documentId },
    { timeout: 30000 }
  );
  return response.data;
}

export async function getOcrCapabilities() {
  const response = await apiClient.get("/ocr/capabilities", {
    timeout: 30000,
  });
  return response.data;
}

export async function ocrStoredPdf(payload) {
  const response = await apiClient.post("/ocr/pdf", payload, {
    timeout: 120000,
  });
  return response.data;
}

export async function ocrUploadedPdf(formData) {
  const response = await apiClient.post("/ocr/pdf/upload", formData, {
    headers: { "Content-Type": undefined },
    timeout: 120000,
  });
  return response.data;
}

export async function generateSearchablePdf(payload) {
  const response = await apiClient.post("/ocr/searchable-pdf", payload, {
    timeout: 120000,
  });
  return response.data;
}

export async function ocrImageFile(formData) {
  const response = await apiClient.post("/ocr/image", formData, {
    headers: { "Content-Type": undefined },
    timeout: 120000,
  });
  return response.data;
}

export async function getAiChatStatus() {
  const response = await apiClient.get("/ai-chat/status", {
    timeout: 30000,
  });
  return response.data;
}

export async function getDocumentIndexStatus(documentId) {
  const response = await apiClient.get(
    `/ai-chat/documents/${documentId}/index-status`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function indexDocumentForChat(
  documentId,
  { forceReindex = false, ocrLanguage = "eng" } = {}
) {
  const response = await apiClient.post(
    `/ai-chat/documents/${documentId}/index`,
    {
      force_reindex: forceReindex,
      ocr_language: ocrLanguage,
    },
    { timeout: 120000 }
  );
  return response.data;
}

export async function createChatSession(payload) {
  const response = await apiClient.post("/ai-chat/sessions", payload, {
    timeout: 30000,
  });
  return response.data;
}

export async function listChatSessions(documentId = null) {
  const response = await apiClient.get("/ai-chat/sessions", {
    params: documentId ? { document_id: documentId } : undefined,
    timeout: 30000,
  });
  return response.data;
}

export async function getChatSessionDetail(sessionId) {
  const response = await apiClient.get(`/ai-chat/sessions/${sessionId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function deleteChatSession(sessionId) {
  const response = await apiClient.delete(`/ai-chat/sessions/${sessionId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function askChatQuestion(sessionId, payload) {
  const response = await apiClient.post(
    `/ai-chat/sessions/${sessionId}/messages`,
    payload,
    { timeout: 90000 }
  );
  return response.data;
}

export async function getUserAiConfig() {
  const response = await apiClient.get("/ai-chat/config", {
    timeout: 30000,
  });
  return response.data;
}

export async function saveUserAiConfig(apiKey) {
  const response = await apiClient.put(
    "/ai-chat/config",
    { api_key: apiKey },
    { timeout: 30000 }
  );
  return response.data;
}

export async function deleteUserAiConfig() {
  const response = await apiClient.delete("/ai-chat/config", {
    timeout: 30000,
  });
  return response.data;
}

export async function summarizePdf({ documentId, summaryLength = "medium" }) {
  const response = await apiClient.post(
    "/ai-intelligence/summarize",
    {
      document_id: documentId,
      summary_length: summaryLength,
    },
    { timeout: 120000 }
  );
  return response.data;
}

export async function extractPdfInformation(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/extract-information",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function recognizePdfEntities(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/recognize-entities",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function extractPdfTables(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/extract-tables",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function classifyPdfDocument(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/classify-document",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function extractPdfInsights(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/extract-insights",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function extractPdfActionItems(documentId) {
  const response = await apiClient.post(
    "/ai-intelligence/extract-action-items",
    { document_id: documentId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function comparePdfDocuments(documentAId, documentBId) {
  const response = await apiClient.post(
    "/ai-intelligence/compare-documents",
    { document_a_id: documentAId, document_b_id: documentBId },
    { timeout: 120000 }
  );
  return response.data;
}

export async function generatePdfReport(payload) {
  const response = await apiClient.post(
    "/ai-intelligence/generate-report",
    payload,
    { timeout: 120000 }
  );
  return response.data;
}

export async function exportPdfReport(report, exportFormat = "pdf") {
  const response = await apiClient.post(
    "/ai-intelligence/export-report",
    { report, export_format: exportFormat },
    { responseType: "blob", timeout: 60000 }
  );
  const disposition = response.headers?.["content-disposition"] || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const fallbackName = `${(report?.document?.filename || "document").replace(
    /\.pdf$/i,
    ""
  )}_${String(report?.report_type || "report").toLowerCase()}_report.${exportFormat}`;
  return {
    blob: response.data,
    filename: match?.[1] || fallbackName,
  };
}

export async function getTranslationLanguages() {
  const response = await apiClient.get("/ai-translation/languages", {
    timeout: 30000,
  });
  return response.data;
}

export async function translatePdf(payload) {
  const response = await apiClient.post("/ai-translation/translate", payload, {
    timeout: 120000,
  });
  return response.data;
}

export async function generateTranslatedPdf(payload) {
  const response = await apiClient.post(
    "/ai-translation/generate-pdf",
    payload,
    { timeout: 120000 }
  );
  return response.data;
}

export async function analyzePdfContextually(payload) {
  const response = await apiClient.post(
    "/ai-translation/contextual-analysis",
    payload,
    { timeout: 120000 }
  );
  return response.data;
}

export async function analyzeCrossLanguageDocuments(payload) {
  const response = await apiClient.post(
    "/ai-translation/cross-language-analysis",
    payload,
    { timeout: 180000 }
  );
  return response.data;
}

export async function getTranslationHistoryPreferences() {
  const response = await apiClient.get("/ai-translation/history/preferences");
  return response.data;
}

export async function updateTranslationHistoryPreferences(historyEnabled) {
  const response = await apiClient.put("/ai-translation/history/preferences", {
    history_enabled: Boolean(historyEnabled),
  });
  return response.data;
}

export async function listTranslationHistory({
  page = 1,
  pageSize = 20,
  operationType,
  documentId,
  sortOrder = "desc",
} = {}) {
  const params = {
    page,
    page_size: pageSize,
    sort_order: sortOrder,
  };
  if (operationType) params.operation_type = operationType;
  if (documentId) params.document_id = documentId;

  const response = await apiClient.get("/ai-translation/history", { params });
  return response.data;
}

export async function getTranslationHistoryDetail(historyId) {
  const response = await apiClient.get(`/ai-translation/history/${historyId}`);
  return response.data;
}

export async function deleteTranslationHistoryItem(historyId) {
  const response = await apiClient.delete(
    `/ai-translation/history/${historyId}`
  );
  return response.data;
}

export async function clearTranslationHistory() {
  const response = await apiClient.delete("/ai-translation/history");
  return response.data;
}

// ---------------------------------------------------------------------------
// Phase 14 (Tasks 2–4): Multi-Document Research & PDF Report Synthesis
// ---------------------------------------------------------------------------

export async function createResearchSession(payload) {
  const response = await apiClient.post("/ai-research/sessions", payload, {
    timeout: 30000,
  });
  return response.data;
}

export async function listResearchSessions({
  page = 1,
  pageSize = 20,
  documentId,
  status,
} = {}) {
  const params = { page, page_size: pageSize };
  if (documentId) params.document_id = documentId;
  if (status) params.status = status;

  const response = await apiClient.get("/ai-research/sessions", {
    params,
    timeout: 30000,
  });
  return response.data;
}

export async function getResearchSession(sessionId) {
  const response = await apiClient.get(`/ai-research/sessions/${sessionId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function updateResearchSession(sessionId, payload) {
  const response = await apiClient.patch(
    `/ai-research/sessions/${sessionId}`,
    payload,
    { timeout: 30000 }
  );
  return response.data;
}

export async function deleteResearchSession(sessionId) {
  const response = await apiClient.delete(`/ai-research/sessions/${sessionId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function attachResearchDocuments(sessionId, documentIds) {
  const response = await apiClient.post(
    `/ai-research/sessions/${sessionId}/documents`,
    { document_ids: documentIds },
    { timeout: 30000 }
  );
  return response.data;
}

export async function detachResearchDocument(sessionId, documentId) {
  const response = await apiClient.delete(
    `/ai-research/sessions/${sessionId}/documents/${documentId}`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function listResearchMessages(
  sessionId,
  { page = 1, pageSize = 20, sortOrder = "asc" } = {}
) {
  const response = await apiClient.get(
    `/ai-research/sessions/${sessionId}/messages`,
    {
      params: {
        page,
        page_size: pageSize,
        sort_order: sortOrder,
      },
      timeout: 30000,
    }
  );
  return response.data;
}

export async function askResearchQuestion(sessionId, payload) {
  const response = await apiClient.post(
    `/ai-research/sessions/${sessionId}/messages`,
    payload,
    { timeout: 180000 }
  );
  return response.data;
}

export async function generateResearchReport(sessionId, payload) {
  const response = await apiClient.post(
    `/ai-research/sessions/${sessionId}/reports`,
    payload,
    { timeout: 180000 }
  );
  return response.data;
}

export async function listResearchReports(
  sessionId,
  { page = 1, pageSize = 20 } = {}
) {
  const response = await apiClient.get(
    `/ai-research/sessions/${sessionId}/reports`,
    {
      params: { page, page_size: pageSize },
      timeout: 30000,
    }
  );
  return response.data;
}

// ---------------------------------------------------------------------------
// Phase 14 (Tasks 5 & 7): AI Workflow Automation Engine
// ---------------------------------------------------------------------------

export async function createWorkflow(payload) {
  const response = await apiClient.post("/ai-workflows", payload, {
    timeout: 30000,
  });
  return response.data;
}

export async function listWorkflows({
  page = 1,
  pageSize = 20,
  isEnabled,
} = {}) {
  const params = { page, page_size: pageSize };
  if (typeof isEnabled === "boolean") {
    params.is_enabled = isEnabled;
  }
  const response = await apiClient.get("/ai-workflows", {
    params,
    timeout: 30000,
  });
  return response.data;
}

export async function getWorkflow(workflowId) {
  const response = await apiClient.get(`/ai-workflows/${workflowId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function updateWorkflow(workflowId, payload) {
  const response = await apiClient.patch(`/ai-workflows/${workflowId}`, payload, {
    timeout: 30000,
  });
  return response.data;
}

export async function enableWorkflow(workflowId) {
  const response = await apiClient.post(`/ai-workflows/${workflowId}/enable`, null, {
    timeout: 30000,
  });
  return response.data;
}

export async function disableWorkflow(workflowId) {
  const response = await apiClient.post(
    `/ai-workflows/${workflowId}/disable`,
    null,
    { timeout: 30000 }
  );
  return response.data;
}

export async function deleteWorkflow(workflowId) {
  const response = await apiClient.delete(`/ai-workflows/${workflowId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function executeWorkflow(workflowId, payload) {
  const response = await apiClient.post(
    `/ai-workflows/${workflowId}/execute`,
    payload,
    { timeout: 240000 }
  );
  return response.data;
}

export async function listWorkflowExecutions({
  page = 1,
  pageSize = 20,
  workflowId,
  researchSessionId,
  status,
} = {}) {
  const params = { page, page_size: pageSize };
  if (workflowId) params.workflow_id = workflowId;
  if (researchSessionId) params.research_session_id = researchSessionId;
  if (status) params.status = status;

  const response = await apiClient.get("/ai-workflows/executions", {
    params,
    timeout: 30000,
  });
  return response.data;
}

export async function getWorkflowExecution(executionId) {
  const response = await apiClient.get(
    `/ai-workflows/executions/${executionId}`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function getWorkflowExecutionProgress(executionId) {
  const response = await apiClient.get(
    `/ai-workflows/executions/${executionId}/progress`,
    { timeout: 30000 }
  );
  return response.data;
}

export async function cancelWorkflowExecution(executionId) {
  const response = await apiClient.post(
    `/ai-workflows/executions/${executionId}/cancel`,
    null,
    { timeout: 30000 }
  );
  return response.data;
}

// ---------------------------------------------------------------------------
// Phase 15: Dashboard, Folders, AI History & Timeline
// ---------------------------------------------------------------------------

export async function listFolders() {
  const response = await apiClient.get("/folders", { timeout: 30000 });
  return response.data;
}

export async function createFolder(name) {
  const response = await apiClient.post("/folders", { name }, { timeout: 30000 });
  return response.data;
}

export async function renameFolder(folderId, name) {
  const response = await apiClient.patch(
    `/folders/${folderId}`,
    { name },
    { timeout: 30000 }
  );
  return response.data;
}

export async function deleteFolder(folderId) {
  const response = await apiClient.delete(`/folders/${folderId}`, {
    timeout: 30000,
  });
  return response.data;
}

export async function moveDocumentsToFolder(folderId, documentIds) {
  const path = folderId
    ? `/folders/${folderId}/documents`
    : "/folders/root/documents";
  const response = await apiClient.post(
    path,
    { document_ids: documentIds },
    { timeout: 30000 }
  );
  return response.data;
}

export async function getDashboardOverview() {
  const response = await apiClient.get("/dashboard/overview", {
    timeout: 30000,
  });
  return response.data;
}

export async function listAiHistory({
  activityType = "all",
  sortOrder = "desc",
  page = 1,
  pageSize = 20,
} = {}) {
  const response = await apiClient.get("/dashboard/ai-history", {
    params: {
      activity_type: activityType,
      sort_order: sortOrder,
      page,
      page_size: pageSize,
    },
    timeout: 30000,
  });
  return response.data;
}

export async function listActivityTimeline({
  category = "all",
  sortOrder = "desc",
  page = 1,
  pageSize = 20,
} = {}) {
  const response = await apiClient.get("/dashboard/timeline", {
    params: {
      category,
      sort_order: sortOrder,
      page,
      page_size: pageSize,
    },
    timeout: 30000,
  });
  return response.data;
}

export default apiClient;
