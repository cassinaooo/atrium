// Client-side fetch wrapper for our OWN API. ONE place that turns a swallowed
// request failure into a full diagnostic — so the catch sites (which only need to
// show the user a toast / roll back optimistic state) stay simple and we still
// learn what actually broke. "Centralize before fanning out": instrument here once
// instead of at every call site.
//
// On a network failure or a non-2xx response it captures the request line, status,
// request/response bodies and a stack (correlated to the server log via the
// x-request-id header it sets), then RE-THROWS / returns the response unchanged so
// existing caller behaviour is untouched.
import { captureRequestFailure } from "./telemetry";
import { withBase } from "./base-path";

function newRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return (input as Request).url;
}

// We only ever send string (JSON) bodies from the app; anything else (FormData,
// streams) we don't try to read back into a diagnostic.
function stringBody(body: BodyInit | null | undefined): string | null {
  return typeof body === "string" ? body : null;
}

/**
 * fetch() for same-origin API calls. Tags the request with x-request-id and, on
 * failure, reports it via captureRequestFailure. Returns the Response (even for
 * non-2xx) and rethrows network errors, exactly like fetch — callers keep their
 * own `if (!res.ok) throw` / try-catch handling.
 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // Root-relative API paths get the /app base path here — call sites keep
  // writing "/api/…" (same centralize-once rule as the failure capture below).
  if (typeof input === "string") input = withBase(input);
  const requestId = newRequestId();
  const method = (init?.method ?? "GET").toUpperCase();
  const url = urlOf(input);

  const headers = new Headers(init?.headers);
  headers.set("x-request-id", requestId);

  let res: Response;
  try {
    res = await fetch(input, { ...init, headers });
  } catch (err) {
    // No response at all (offline, DNS, CORS, abort): capture and rethrow.
    captureRequestFailure(err, {
      requestId,
      method,
      url,
      status: null,
      requestBody: stringBody(init?.body),
      responseBody: null,
    });
    throw err;
  }

  if (!res.ok) {
    let responseBody: string | null = null;
    try {
      responseBody = await res.clone().text();
    } catch {
      /* body may be unreadable; status still tells the story */
    }
    captureRequestFailure(new Error(`HTTP ${res.status} ${method} ${new URL(url, "http://x").pathname}`), {
      requestId,
      method,
      url,
      status: res.status,
      requestBody: stringBody(init?.body),
      responseBody,
    });
  }

  return res;
}
