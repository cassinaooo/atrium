import { logger } from "./logger";

// Generic over the params shape so catch-all routes ([...path] → string[])
// satisfy Next's build-time typed-route check; plain routes keep the
// Record<string, string> default with zero changes.
type RouteContext<P> = { params: Promise<P> };
type Handler<P> = (req: Request, ctx: RouteContext<P>) => Promise<Response>;

// Cap logged bodies so a large payload can't blow up a log line.
const MAX_LOG_BODY = 8000;

function serverRequestId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.round(Math.random() * 1e9).toString(36)}`;
  }
}

// Only log textual bodies (JSON / text). Binary responses — notably the TTS
// audio/mp4 stream — are skipped so we never buffer or dump audio into the logs.
function isTextual(contentType: string | null): boolean {
  if (!contentType) return false;
  return /^application\/(json|[\w.+-]*\+json)\b/i.test(contentType) || /^text\//i.test(contentType);
}

async function readBody(r: Request | Response): Promise<string | undefined> {
  // Check content-type BEFORE clone() so binary responses are never tee'd.
  if (!isTextual(r.headers.get("content-type"))) return undefined;
  try {
    const text = await r.clone().text();
    if (!text) return undefined;
    return text.length > MAX_LOG_BODY ? `${text.slice(0, MAX_LOG_BODY)}…(+${text.length - MAX_LOG_BODY} more)` : text;
  } catch {
    return undefined;
  }
}

// Wraps an API route handler with structured request/response logging. Logs full
// request + response bodies (text only) and a requestId — echoed in the
// x-request-id response header and matching the client's captureRequestFailure, so
// a failed request can be traced end to end (client stack <-> server body).
export function withLogging<P = Record<string, string>>(
  handler: Handler<P>
): Handler<P> {
  return async (req, ctx) => {
    const path = new URL(req.url).pathname;
    const method = req.method;
    const requestId = req.headers.get("x-request-id") || serverRequestId();
    const start = Date.now();
    const requestBody = await readBody(req);
    logger.info("api.request", { requestId, method, path, body: requestBody });
    try {
      const res = await handler(req, ctx);
      const responseBody = await readBody(res);
      logger.info("api.response", {
        requestId,
        method,
        path,
        status: res.status,
        ms: Date.now() - start,
        body: responseBody,
      });
      try {
        res.headers.set("x-request-id", requestId);
      } catch {
        /* some responses have immutable headers; the log still has the id */
      }
      return res;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error("api.response", { requestId, method, path, status: 500, ms: Date.now() - start, error });
      throw err;
    }
  };
}
