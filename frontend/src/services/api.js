import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000/api/v1";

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
  timeout: 10000,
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

export default apiClient;
