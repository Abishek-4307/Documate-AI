import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000/api/v1";

/**
 * Reusable Axios instance configured for DocuMate AI backend communication.
 */
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

// Request interceptor: prepared for future JWT Authorization header injection (Phase 3)
apiClient.interceptors.request.use(
  (config) => {
    // Future Phase 3: attach bearer token when authentication is implemented
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: normalizes API and network errors consistently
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
    const message =
      data?.detail ||
      data?.message ||
      `Request failed with status code ${status}.`;

    return Promise.reject({
      status,
      message,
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

export default apiClient;
