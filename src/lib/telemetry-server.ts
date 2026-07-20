// Server-side product-analytics seam (posthog-node). The mirror of the client
// telemetry seam for the few events that are SERVER-authoritative:
//   - the client can't emit them (a Web Push delivered to the RECIPIENT's device —
//     the sender's browser never knows), or
//   - they must survive an ad-blocker (Brave/uBlock block *.posthog.com in the
//     browser, so a client-only growth metric silently vanishes; the server can't
//     be blocked).
//
// SERVER-ONLY: this pulls posthog-node and must never be imported from a client
// bundle. It reads the PUBLIC per-env project token at runtime (Vercel injects the
// prod token in prod, preview token in preview), with optional server-only overrides.
// Best-effort by design — it never throws and never fails the request it rides on.
import { PostHog } from "posthog-node";
import { resolvePosthogSettings } from "@/lib/posthog-config";
import { logger } from "@/lib/logger";

// Server-authoritative product events. Kept a tiny closed union so a typo can't
// invent an event. Both carry the RECIPIENT's internal (non-PII) user id as the
// distinct id, so the recipient's timeline shows the incoming share + its push.
export type ServerAnalyticsEvent =
  | "share.received"
  | "push.sent"
  // Payment-status TRANSITIONS, emitted from the Stripe webhook (server is the only
  // place that learns them, and an ad-blocker can't drop a server event). Keyed on
  // the user's google_id — the SAME distinct id the client identifies with — so the
  // acquired→regular funnel joins the client-side subscription.* funnel on one person.
  | "payment.acquired"
  | "payment.regular"
  | "payment.failure"
  | "payment.unsubscribed"
  // Marketing attribution (utm_*/ref/code links): persisted at first sign-in
  // (user.attributed) or merely logged for a returning user (attribution.touch).
  // Server-side because it fires inside the OAuth callback — no client runs.
  | "user.attributed"
  | "attribution.touch"
  // A signup arrived with a promo code that didn't apply (dead/expired/capped) —
  // fired from applySignupAttribution with the classified reason.
  | "attribution.promo_rejected";

export type ServerAnalyticsProps = Record<string, string | number | boolean | null>;

// Module singleton. `undefined` = not yet resolved; `null` = PostHog is off (no
// token / disabled) so every capture no-ops.
let cached: PostHog | null | undefined;

function getClient(): PostHog | null {
  if (cached !== undefined) return cached;
  const settings = resolvePosthogSettings({
    key: process.env.POSTHOG_KEY || process.env.NEXT_PUBLIC_POSTHOG_KEY,
    host: process.env.POSTHOG_HOST || process.env.NEXT_PUBLIC_POSTHOG_HOST,
    disabled: process.env.POSTHOG_DISABLED,
  });
  // flushAt:1 + flushInterval:0 → send on capture; we still await flush() below so
  // the event leaves before the serverless function can freeze/return.
  cached = settings ? new PostHog(settings.key, { host: settings.host, flushAt: 1, flushInterval: 0 }) : null;
  return cached;
}

/**
 * Capture a server-authoritative product event and flush before returning. Never
 * throws. `distinctId` is the internal user UUID (non-PII); `properties` must be
 * bounded primitives — NEVER passage text, email, or other PII.
 */
export async function captureServer(
  distinctId: string,
  event: ServerAnalyticsEvent,
  properties?: ServerAnalyticsProps,
  /** Optional PostHog person props ($set) to attach to the same capture. */
  setPersonProps?: ServerAnalyticsProps
): Promise<void> {
  const client = getClient();
  if (!client || !distinctId) return;
  try {
    client.capture({
      distinctId,
      event,
      properties: {
        ...properties,
        source: "server",
        ...(setPersonProps ? { $set: setPersonProps } : {}),
      },
    });
    // Guarantee egress on serverless: the function may freeze the instant the handler
    // resolves, dropping a queued-but-unsent event otherwise.
    await client.flush();
  } catch (err) {
    // Analytics must never break the request it rides on.
    logger.warn("posthog.server_capture_failed", { event, error: err instanceof Error ? err.message : String(err) });
  }
}

// Test seam: drop the memoised client so a test can re-resolve with different env.
export function __resetServerAnalyticsForTest(): void {
  cached = undefined;
}
