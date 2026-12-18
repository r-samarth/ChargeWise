import { auth } from "./firebase";

const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim();
const defaultApiBase = import.meta.env.PROD
  ? "https://chargewise-api.samarthr.workers.dev/api/v1"
  : "http://localhost:8001/api/v1";
const API_BASE = (configuredApiBase || defaultApiBase).replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    authRequired?: boolean;
    formData?: FormData;
    signal?: AbortSignal;
  } = {}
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

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: fetchBody, signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof TypeError) {
      throw new ApiError(
        0,
        `Cannot reach the ChargeWise API at ${API_BASE}. Verify that the backend is running and allows this website in CORS_ORIGINS.`
      );
    }
    throw error;
  }

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let parsed: { detail?: string } = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { detail: text || res.statusText };
  }
  if (!res.ok) {
    throw new ApiError(res.status, parsed.detail || `Request failed (${res.status})`);
  }
  return parsed as T;
}
