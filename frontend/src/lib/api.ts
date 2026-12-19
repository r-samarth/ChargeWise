import { auth } from "./firebase";

const configuredPrimary = import.meta.env.VITE_PRIMARY_API_BASE_URL?.trim();
const configuredLegacy = import.meta.env.VITE_API_BASE_URL?.trim();
const defaultPrimary = import.meta.env.PROD
  ? "https://chargewise-api.samarthr.workers.dev/api/v1"
  : "http://localhost:8001/api/v1";
const PRIMARY_API_BASE = (configuredPrimary || configuredLegacy || defaultPrimary).replace(/\/$/, "");
const configuredFallback = import.meta.env.VITE_FALLBACK_API_BASE_URL?.trim();
const defaultFallback = import.meta.env.PROD
  ? "https://chargewise-6p9m.onrender.com/api/v1"
  : "";
const FALLBACK_API_BASE = (configuredFallback || defaultFallback).replace(/\/$/, "");
const CIRCUIT_KEY = "chargewise-primary-api-failed-until";
const CIRCUIT_COOLDOWN_MS = 60_000;
const RETRYABLE_STATUSES = new Set([0, 500, 502, 503, 504]);
const PRIMARY_READ_TIMEOUT_MS = 12_000;
const BACKUP_READ_TIMEOUT_MS = 45_000;
const BACKUP_RETRY_DELAY_MS = 1_200;

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type ApiBackend = "primary" | "backup" | "unavailable";
export interface ApiStatusSnapshot {
  backend: ApiBackend;
  backupConfigured: boolean;
  wakingBackup: boolean;
}

function readCircuitUntil(): number {
  try {
    return Number(window.sessionStorage.getItem(CIRCUIT_KEY)) || 0;
  } catch {
    return 0;
  }
}

let primaryFailedUntil = typeof window === "undefined" ? 0 : readCircuitUntil();
let statusSnapshot: ApiStatusSnapshot = {
  backend: primaryFailedUntil > Date.now() && FALLBACK_API_BASE ? "backup" : "primary",
  backupConfigured: Boolean(FALLBACK_API_BASE),
  wakingBackup: false,
};
const statusListeners = new Set<() => void>();

function publishBackend(backend: ApiBackend): void {
  if (statusSnapshot.backend === backend) return;
  statusSnapshot = { ...statusSnapshot, backend };
  for (const listener of statusListeners) listener();
}

export function getApiStatusSnapshot(): ApiStatusSnapshot {
  return statusSnapshot;
}

export function subscribeApiStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function openPrimaryCircuit(): void {
  primaryFailedUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
  try {
    window.sessionStorage.setItem(CIRCUIT_KEY, String(primaryFailedUntil));
  } catch {
    // Session storage may be blocked; in-memory circuit breaking still works.
  }
  publishBackend("backup");
}

function markPrimaryHealthy(): void {
  primaryFailedUntil = 0;
  try {
    window.sessionStorage.removeItem(CIRCUIT_KEY);
  } catch {
    // The live request still proves the primary is reachable.
  }
  publishBackend("primary");
}

function markServicesUnavailable(): void {
  statusSnapshot = { ...statusSnapshot, backend: "unavailable", wakingBackup: false };
  for (const listener of statusListeners) listener();
}

function isPrimaryCircuitOpen(): boolean {
  if (primaryFailedUntil <= Date.now()) {
    if (primaryFailedUntil) markPrimaryHealthy();
    return false;
  }
  return true;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function requestFrom<T>(
  base: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  fetchBody: BodyInit | undefined,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) forwardAbort();
  else signal?.addEventListener("abort", forwardAbort, { once: true });
  const timeoutId = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: fetchBody,
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeoutMs && controller.signal.aborted) {
      throw new ApiError(0, `The API request timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    }
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof TypeError) {
      throw new ApiError(0, "The API server could not be reached. Check the network connection and try again.");
    }
    throw error;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    signal?.removeEventListener("abort", forwardAbort);
  }

  if (res.status === 204) return undefined as T;

  const responseText = await res.text();
  let parsed: unknown = {};
  try {
    parsed = responseText ? JSON.parse(responseText) : {};
  } catch {
    parsed = responseText || res.statusText;
  }

  if (!res.ok) {
    const record = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
    const detail = typeof record.detail === "string"
      ? record.detail
      : typeof record.message === "string"
        ? record.message
        : typeof parsed === "string" && parsed
          ? parsed.slice(0, 400)
          : `Request failed (${res.status})`;
    // Infrastructure responses must not expose provider names, stack traces,
    // hostnames, or deployment details in customer-facing UI.
    const safeDetail = res.status >= 500
      ? "The service is temporarily unavailable. Please try again shortly."
      : detail;
    throw new ApiError(res.status, safeDetail);
  }
  return parsed as T;
}

function isRetryable(error: unknown): error is ApiError {
  return error instanceof ApiError && RETRYABLE_STATUSES.has(error.status);
}

function publishWakingBackup(wakingBackup: boolean): void {
  if (statusSnapshot.wakingBackup === wakingBackup) return;
  statusSnapshot = { ...statusSnapshot, wakingBackup };
  for (const listener of statusListeners) listener();
}

async function requestBackupWithRetry<T>(
  path: string,
  headers: Record<string, string>,
  fetchBody: BodyInit | undefined,
  signal?: AbortSignal,
): Promise<T> {
  publishWakingBackup(true);
  try {
    try {
      return await requestFrom<T>(
        FALLBACK_API_BASE, path, "GET", headers, fetchBody, signal, BACKUP_READ_TIMEOUT_MS,
      );
    } catch (firstError) {
      if (!isRetryable(firstError)) throw firstError;
      // Render's free instance may be waking from sleep. GET is idempotent, so
      // retry once after startup has had a moment to finish.
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(new DOMException("The request was aborted.", "AbortError"));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, BACKUP_RETRY_DELAY_MS);
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
      return await requestFrom<T>(
        FALLBACK_API_BASE, path, "GET", headers, fetchBody, signal, BACKUP_READ_TIMEOUT_MS,
      );
    }
  } finally {
    publishWakingBackup(false);
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    authRequired?: boolean;
    formData?: FormData;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const { method = "GET", body, authRequired = false, formData, signal } = options;
  const authHeader = await getBearerHeader();
  if (authRequired && !authHeader.Authorization) {
    throw new ApiError(401, "You must be signed in to access this resource.");
  }

  const headers: Record<string, string> = { ...authHeader };
  let fetchBody: BodyInit | undefined;
  if (formData) fetchBody = formData;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    fetchBody = JSON.stringify(body);
  }

  const hasFallback = Boolean(FALLBACK_API_BASE) &&
    FALLBACK_API_BASE !== PRIMARY_API_BASE;
  const canFailOver = method === "GET" && hasFallback;
  const primaryCircuitOpen = hasFallback && isPrimaryCircuitOpen();

  // Never split writes between D1 and Postgres. Once a transient primary
  // outage is known, block subsequent mutations locally until the primary
  // is probed again; they are not queued or replayed against the backup.
  if (primaryCircuitOpen && method !== "GET") {
    throw new ApiError(
      503,
      "This action is temporarily unavailable while we restore service. Please try again shortly.",
    );
  }

  // While the primary circuit is open, use the backup for reads first.
  if (canFailOver && primaryCircuitOpen) {
    try {
      const result = await requestBackupWithRetry<T>(path, headers, fetchBody, signal);
      publishBackend("backup");
      return result;
    } catch (backupError) {
      if (!isRetryable(backupError)) throw backupError;
      // One probe is allowed when the backup also fails, so recovery is detected promptly.
      try {
        const result = await requestFrom<T>(
          PRIMARY_API_BASE, path, method, headers, fetchBody, signal,
          method === "GET" ? PRIMARY_READ_TIMEOUT_MS : undefined,
        );
        markPrimaryHealthy();
        return result;
      } catch (primaryError) {
        if (isRetryable(primaryError)) {
          markServicesUnavailable();
          throw new ApiError(503, "ChargeWise is temporarily unavailable. Please try again in a little while.");
        }
        throw primaryError;
      }
    }
  }

  try {
    const result = await requestFrom<T>(
      PRIMARY_API_BASE, path, method, headers, fetchBody, signal,
      method === "GET" ? PRIMARY_READ_TIMEOUT_MS : undefined,
    );
    markPrimaryHealthy();
    return result;
  } catch (primaryError) {
    if (!isRetryable(primaryError)) throw primaryError;

    if (hasFallback) openPrimaryCircuit();
    if (!canFailOver) throw primaryError;

    try {
      const result = await requestBackupWithRetry<T>(path, headers, fetchBody, signal);
      publishBackend("backup");
      return result;
    } catch (backupError) {
      if (isRetryable(backupError)) {
        markServicesUnavailable();
        throw new ApiError(503, "ChargeWise is temporarily unavailable. Please try again in a little while.");
      }
      throw backupError;
    }
  }
}
