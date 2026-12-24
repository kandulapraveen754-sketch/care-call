import { supabase } from "../lib/supabase";
import type { ApiResult } from "./types";

const RAW_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";
export const API_BASE_URL = RAW_BASE_URL.replace(/\/+$/, "");
export const API_V1_PREFIX = "/api/v1";

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly isTransient: boolean;

  constructor(status: number, detail: string, isTransient = false) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.isTransient = isTransient;
  }
}

interface RequestOptions extends Omit<RequestInit, "signal"> {
  timeoutMs?: number;
  /** Safe automatic retries for idempotent GET/HEAD requests only. */
  retries?: number;
}

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [350, 800];

// Deduplicate concurrent identical GET requests (e.g., React StrictMode double-mount
// or overlapping dashboard syncs) so we never trigger duplicate backend load.
const inflightGets = new Map<string, Promise<ApiResult<unknown>>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isSafeMethod(method: string | undefined): boolean {
  const m = (method ?? "GET").toUpperCase();
  return m === "GET" || m === "HEAD";
}

function hasAuthHeader(headers: HeadersInit | undefined): boolean {
  if (!headers) return false;
  if (headers instanceof Headers) {
    return headers.has("Authorization");
  }
  if (Array.isArray(headers)) {
    return headers.some(([k]) => k.toLowerCase() === "authorization");
  }
  return Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
}

async function executeOnce<T>(
  url: string,
  timeoutMs: number,
  headers: HeadersInit | undefined,
  init: Omit<RequestInit, "signal" | "headers">,
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  let didTimeout = false;
  const timeoutId = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      signal: controller.signal,
    });

    const latencyMs = Math.round(performance.now() - startedAt);

    if (!response.ok) {
      let detail = `Request failed with HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { detail?: string };
        if (body.detail) {
          detail = body.detail;
        }
      } catch {
        // Leave fallback HTTP status message when response body is not JSON.
      }
      throw new ApiError(
        response.status,
        detail,
        TRANSIENT_HTTP_STATUSES.has(response.status),
      );
    }

    const data = (await response.json()) as T;
    return { data, latencyMs };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      if (didTimeout) {
        throw new ApiError(0, "Backend request timed out.", true);
      }
      throw new ApiError(0, "Backend request was cancelled before completing.", true);
    }
    throw new ApiError(0, "Unable to reach the CareCall backend API.", true);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function executeWithRetry<T>(
  url: string,
  timeoutMs: number,
  retries: number,
  headers: HeadersInit | undefined,
  init: Omit<RequestInit, "signal" | "headers">,
): Promise<ApiResult<T>> {
  let attempt = 0;
  while (true) {
    try {
      return await executeOnce<T>(url, timeoutMs, headers, init);
    } catch (error) {
      const retryable =
        error instanceof ApiError && error.isTransient && attempt < retries;
      if (!retryable) {
        throw error;
      }
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      attempt += 1;
      await sleep(delay);
    }
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const { timeoutMs = 20000, headers, retries, ...init } = options;
  const safe = isSafeMethod(init.method);
  const maxRetries = safe ? (retries ?? 2) : 0;

  let mergedHeaders: HeadersInit | undefined = headers;
  if (!hasAuthHeader(headers) && supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        mergedHeaders = {
          ...(headers instanceof Headers
            ? Object.fromEntries(headers.entries())
            : Array.isArray(headers)
              ? Object.fromEntries(headers)
              : headers),
          Authorization: `Bearer ${token}`,
        };
      }
    } catch {
      // Proceed without Authorization header when no active session exists.
    }
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API_BASE_URL}${API_V1_PREFIX}${normalizedPath}`;

  // Deduplicate safe unauthenticated GETs while already in flight.
  const canDedupe = safe && !init.body && !hasAuthHeader(mergedHeaders);
  if (canDedupe) {
    const existing = inflightGets.get(url);
    if (existing) {
      return existing as Promise<ApiResult<T>>;
    }
    const pending = executeWithRetry<T>(
      url,
      timeoutMs,
      maxRetries,
      mergedHeaders,
      init,
    ).finally(() => {
      inflightGets.delete(url);
    });
    inflightGets.set(url, pending as Promise<ApiResult<unknown>>);
    return pending;
  }

  return executeWithRetry<T>(url, timeoutMs, maxRetries, mergedHeaders, init);
}
