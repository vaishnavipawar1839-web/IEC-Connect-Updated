import axios from "axios";
import { clearAuthStorage } from "../utils/authStorage";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";
const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});

const REFRESH_URL = "/users/refresh-token";
const CSRF_URL = "/users/csrf-token";
let csrfToken = null;
let csrfRequest = null;

const clearLegacyAuth = () => {
  clearAuthStorage();
  csrfToken = null;
};

function clearAuthAndRedirect() {
  clearLegacyAuth();
  const currentPath = window.location.pathname + window.location.search;
  window.location.replace(`/login?redirect=${encodeURIComponent(currentPath)}`);
}

export const ensureCsrfToken = async () => {
  if (csrfToken) return csrfToken;
  if (!csrfRequest) {
    const url = `${apiBaseUrl.replace(/\/$/, "")}${CSRF_URL}`;
    csrfRequest = axios.get(url, { withCredentials: true })
      .then((response) => {
        csrfToken = response.data.csrfToken;
        if (typeof csrfToken !== "string" || !csrfToken) {
          throw new Error("CSRF token response was invalid");
        }
        return csrfToken;
      })
      .finally(() => {
        csrfRequest = null;
      });
  }
  return csrfRequest;
};

export const resetCsrfToken = () => {
  csrfToken = null;
};

api.interceptors.request.use(async (config) => {
  if (["post", "put", "patch", "delete"].includes(config.method?.toLowerCase())) {
    const token = await ensureCsrfToken();
    if (typeof config.headers?.set === "function") {
      config.headers.set("X-CSRF-Token", token);
    } else {
      config.headers = { ...config.headers, "X-CSRF-Token": token };
    }
  }
  return config;
});

let isRefreshing = false;
let failedQueue = [];

function processQueue(error) {
  failedQueue.forEach((request) => (error ? request.reject(error) : request.resolve()));
  failedQueue = [];
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const code = error.response?.data?.code;

    if (
      status === 403 &&
      code === "CSRF_TOKEN_INVALID" &&
      originalRequest &&
      !originalRequest._csrfRetry
    ) {
      originalRequest._csrfRetry = true;
      csrfToken = null;
      await ensureCsrfToken();
      return api(originalRequest);
    }

    if (originalRequest?.url?.includes(REFRESH_URL)) {
      return Promise.reject(error);
    }

    if (status === 401 && originalRequest && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(() => api(originalRequest));
      }

      originalRequest._retry = true;
      isRefreshing = true;
      try {
        await api.post(REFRESH_URL);
        processQueue(null);
        return api(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError);
        if (refreshError.response?.status === 401) clearAuthAndRedirect();
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export default api;
