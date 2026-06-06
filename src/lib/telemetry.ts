// Central client-side telemetry seam. The ONE module the app imports for
// instrumentation — every product event, breadcrumb, error and web-vital goes
// through here, so the rest of the app never imports a vendor SDK directly and
// PII scrubbing lives in exactly one place ("centralize before fanning out").
//
// Vendors (chosen in the instrumentation proposal):
//   - Sentry (@sentry/nextjs)  — errors + breadcrumbs ("what broke" + "the trail").
//   - Vercel Analytics         — product events + web-vitals ("what users do").
//
// Both are gated on a real `window` so importing this module during SSR (or in a
// node unit test, or before Sentry.init runs) is a harmless no-op. Sentry's own
// init is gated on NEXT_PUBLIC_SENTRY_DSN in instrumentation-client.ts; an
// uninitialised Sentry call is itself a safe no-op, so nothing leaves the client
// until a DSN is configured.
import * as Sentry from "@sentry/nextjs";
import { track as vercelTrack } from "@vercel/analytics";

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

// Only bounded primitives ever leave the client — never objects, arrays, or the
// content itself.
export type TelemetryProps = Record<string, string | number | boolean | null | undefined>;

// Privacy posture (anonymous, no PII): we capture action names + bounded metadata
// (counts, durations, status, device, strategy), NEVER the user's saved content.
// Any prop whose KEY hints at content/identity is dropped before egress — a
// belt-and-suspenders guard so a future call site can't accidentally leak a
// saved URL, snippet body, title, or the user's email/name.
const BLOCKED_KEY = /url|href|link|body|content|markdown|html|text|title|email|name|token|secret|query|search/i;

function enabled(): boolean {
  return typeof window !== "undefined";
}

/**
 * Strip any key that looks like user content/PII and any non-primitive value,
 * returning a flat object safe to send to a third party. Exported for unit tests
 * and so callers can pre-scrub if they build context incrementally.
 */
export function scrub(props?: TelemetryProps): TelemetryProps {
  const out: TelemetryProps = {};
  if (!props) return out;
  for (const [k, v] of Object.entries(props)) {
    if (BLOCKED_KEY.test(k)) continue;
    if (v === null || v === undefined) continue;
    const t = typeof v;
    if (t === "string" || t === "number" || t === "boolean") out[k] = v;
  }
  return out;
}

/** Emit a product event (→ Vercel Analytics) and leave a Sentry breadcrumb so the
 *  event also shows up in the trail of any later error. */
export function trackEvent(event: TelemetryEvent, props?: TelemetryProps): void {
  if (!enabled()) return;
  const data = scrub(props);
  try {
    vercelTrack(event, data);
  } catch {
    /* analytics must never break the app */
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
    Sentry.addBreadcrumb({ category, message, data: scrub(data), level: "info" });
  } catch {
    /* ignore */
  }
}

/** Report a client error to Sentry with scrubbed extra context. */
export function captureError(error: unknown, context?: TelemetryProps): void {
  if (!enabled()) return;
  try {
    const extra = scrub(context);
    Sentry.captureException(error, Object.keys(extra).length ? { extra } : undefined);
  } catch {
    /* ignore */
  }
}

export interface Vital {
  name: string;
  value: number;
  rating?: string;
  id?: string;
}

/** Forward a Web Vital (LCP/INP/CLS/TTFB/FCP) to both vendors — a Vercel event
 *  for trends and a Sentry breadcrumb so vitals are visible in error context. */
export function reportVital(metric: Vital): void {
  if (!enabled()) return;
  const data = { metric: metric.name, value: Math.round(metric.value), rating: metric.rating ?? null };
  try {
    vercelTrack("web_vital", data);
  } catch {
    /* ignore */
  }
  try {
    Sentry.addBreadcrumb({ category: "web-vital", message: metric.name, data, level: "info" });
  } catch {
    /* ignore */
  }
}
