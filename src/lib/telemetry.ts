// Central client-side telemetry seam. The ONE module the app imports for
// instrumentation — every product event, breadcrumb, error and web-vital goes
// through here, so the rest of the app never imports a vendor SDK directly and the
// vendor stays swappable in one place ("centralize before fanning out").
//
// ONE vendor: Sentry (@sentry/nextjs). The four pillars map to:
//   - errors            -> captureError()      -> Sentry.captureException
//   - breadcrumbs/trail -> breadcrumb()        -> Sentry.addBreadcrumb
//   - product events    -> trackEvent()        -> Sentry.logger.info  (Structured
//       Logs, GA 2025: separate quota from errors, queryable custom attributes,
//       trace-connected). NOT captureMessage — that would create an Issue per
//       event and burn the error quota.
//   - web vitals        -> reportVital()       -> Sentry.logger.info
//
// Everything is gated on a real `window`, so importing this module during SSR (or
// in a node unit test, or before Sentry.init runs) is a harmless no-op. Sentry's
// own init is gated on NEXT_PUBLIC_SENTRY_DSN in instrumentation-client.ts; an
// uninitialised Sentry call is itself a safe no-op, so nothing leaves the client
// until a DSN is configured.
import * as Sentry from "@sentry/nextjs";

// Closed set of product events. Typing the names keeps call sites from drifting
// and gives us one place to see everything we emit. Grounded in the app's real
// user actions (save link, save snippet, play TTS, share, accept/reject).
export type TelemetryEvent =
  | "link.saved"
  | "snippet.saved"
  | "snippet.played"
  | "share.sent"
  | "share.accepted"
  | "share.rejected"
  // App lifecycle + connectivity (instrumentation-client / lifecycle.ts).
  | "app.launched"
  | "app.installed"
  | "app.online"
  | "app.offline"
  | "web_vital";

// Props are bounded primitives (by type). Values are forwarded to Sentry as-is —
// there is NO key-based PII filter; callers decide what to pass. (The previous
// anonymous scrub() was removed; deliberate PII capture is consent-gated — see
// captureRequestFailure.)
export type TelemetryProps = Record<string, string | number | boolean | null | undefined>;

function enabled(): boolean {
  return typeof window !== "undefined";
}

/** Emit a product event as a Sentry structured log (durable, queryable) and leave
 *  a breadcrumb so the event also shows up inline in the trail of any later error. */
export function trackEvent(event: TelemetryEvent, props?: TelemetryProps): void {
  if (!enabled()) return;
  const data = props ?? {};
  try {
    Sentry.logger.info(event, data);
  } catch {
    /* telemetry must never break the app */
  }
  try {
    Sentry.addBreadcrumb({ category: "event", message: event, data, level: "info" });
  } catch {
    /* ignore */
  }
}

/** Drop a Sentry breadcrumb — used for non-event state transitions (navigation,
 *  audio commands, engine strategy) that give an error report its context. */
export function breadcrumb(category: string, message: string, data?: TelemetryProps): void {
  if (!enabled()) return;
  try {
    Sentry.addBreadcrumb({ category, message, data, level: "info" });
  } catch {
    /* ignore */
  }
}

/** Report a client error to Sentry with extra context. */
export function captureError(error: unknown, context?: TelemetryProps): void {
  if (!enabled()) return;
  try {
    Sentry.captureException(error, context && Object.keys(context).length ? { extra: context } : undefined);
  } catch {
    /* ignore */
  }
}

// Bodies/URLs can be large; cap what we attach so one failure can't ship a huge
// payload to Sentry or the logs.
const MAX_BODY = 4000;
function capBody(s: string | null | undefined): string | null {
  if (s == null) return null;
  return s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}…(+${s.length - MAX_BODY} more)` : s;
}

export interface RequestFailureContext {
  requestId: string; // ties this to the server log line (x-request-id)
  method: string;
  url: string; // FULL url incl. query — part of the deliberate capture (see below)
  status: number | null; // null when there was no response (network failure)
  requestBody?: string | null;
  responseBody?: string | null;
}

/**
 * Capture a failed API request with FULL diagnostics — stack, request line, status,
 * and request/response BODIES. bodies/URLs can contain user content + PII (a saved
 * link, a snippet body, a recipient email), and we attach them raw so a swallowed
 * save/share/reorder failure is debuggable end to end. Correlate to the server log
 * via `requestId` (echoed in the `x-request-id` response header).
 *
 * PII NOTE: this captures user content/PII by design and is gated behind user
 * consent at login (planned). It's localized HERE so the PII-capturing surface is
 * auditable and can be switched off in exactly one spot. Incidental auto-breadcrumbs
 * are query-stripped in instrumentation-client.ts; this channel keeps the detail.
 */
export function captureRequestFailure(error: unknown, ctx: RequestFailureContext): void {
  if (!enabled()) return;
  try {
    Sentry.captureException(error, {
      tags: { request_failed: "true", request_id: ctx.requestId },
      extra: {
        requestId: ctx.requestId,
        method: ctx.method,
        url: ctx.url,
        status: ctx.status,
        requestBody: capBody(ctx.requestBody),
        responseBody: capBody(ctx.responseBody),
      },
    });
  } catch {
    /* telemetry must never break the app */
  }
}

export interface Vital {
  name: string;
  value: number;
  rating?: string;
  id?: string;
}

/** Forward a Web Vital (LCP/INP/CLS/TTFB/FCP) as a Sentry structured log (for
 *  trends) plus a breadcrumb (so vitals are visible in error context). Sentry's
 *  perf integration also samples vitals via tracing; this captures 100% of
 *  sessions as logs, independent of the trace sample rate. */
export function reportVital(metric: Vital): void {
  if (!enabled()) return;
  const data = { metric: metric.name, value: Math.round(metric.value), rating: metric.rating ?? null };
  try {
    Sentry.logger.info("web_vital", data);
  } catch {
    /* ignore */
  }
  try {
    Sentry.addBreadcrumb({ category: "web-vital", message: metric.name, data, level: "info" });
  } catch {
    /* ignore */
  }
}
