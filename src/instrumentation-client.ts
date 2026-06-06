// Client-side instrumentation entry point (Next.js file convention). Runs after
// the HTML loads but BEFORE React hydration, so it's the right place to stand up
// error tracking before anything can throw. See
// node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.md
//
// Sentry is initialised here, gated on NEXT_PUBLIC_SENTRY_DSN: with no DSN
// configured (local dev, CI, anyone who hasn't set up a project) nothing is sent
// and the whole telemetry seam stays a no-op. We init Sentry MANUALLY rather than
// via withSentryConfig so the build is never wrapped (no source-map upload step
// that can break the Next build) — source-map upload is a deliberate later slice.
import * as Sentry from "@sentry/nextjs";
// Offline transport lives in the browser SDK (re-exported into the client bundle).
// It queues events in IndexedDB while offline and flushes on reconnect — without
// it, errors that happen WHILE disconnected (the disconnection-correlated ones we
// most want) are silently dropped.
import { makeBrowserOfflineTransport, makeFetchTransport } from "@sentry/browser";
import { breadcrumb } from "@/lib/telemetry";
import { registerLifecycle } from "@/lib/lifecycle";
import { resolveSentrySettings } from "@/lib/sentry-config";

// NEXT_PUBLIC_* read by direct member access here so Next inlines them into the
// client bundle; the helper just decides on/off + environment. Runs in dev,
// preview and prod (tagged accordingly); the Playwright webServer sets
// NEXT_PUBLIC_SENTRY_DISABLED=1 so automated tests stay out of the stream.
const settings = resolveSentrySettings({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  disabled: process.env.NEXT_PUBLIC_SENTRY_DISABLED,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
  vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
  nodeEnv: process.env.NODE_ENV,
});

if (settings) {
  Sentry.init({
    dsn: settings.dsn,
    environment: settings.environment,
    // Modest tracing sample — perf signal without flooding the free tier.
    tracesSampleRate: 0.1,
    // Anonymous posture: never attach IP/cookies/user identifiers.
    sendDefaultPii: false,
    // Structured Logs (GA 2025): the durable channel for product events + vitals
    // (Sentry.logger.*), on a separate quota from errors.
    enableLogs: true,
    // Survive disconnections: queue offline, flush on reconnect.
    transport: makeBrowserOfflineTransport(makeFetchTransport),
    // Sentry auto-records fetch/xhr/navigation breadcrumbs with the FULL url — which
    // can carry content/PII (e.g. /api/shares/recipient?email=…). Strip the query so
    // these incidental breadcrumbs stay anonymous on every event. (The deliberate,
    // consented request-failure capture in captureRequestFailure keeps full detail.)
    beforeBreadcrumb(crumb) {
      const data = crumb.data as { url?: unknown } | undefined;
      if (data && typeof data.url === "string") {
        try {
          const u = new URL(data.url, "http://localhost");
          data.url = u.origin === "http://localhost" ? u.pathname : `${u.origin}${u.pathname}`;
        } catch {
          /* leave non-URL strings alone */
        }
      }
      return crumb;
    },
  });
}

// Lifecycle + connectivity instrumentation runs regardless of Sentry DSN — the
// product events still flow to Vercel, and the seam no-ops cleanly if neither
// vendor is configured.
registerLifecycle();

// Navigation breadcrumbs — the trail that leads to an error. Path only (no query
// string), so we never capture content that a saved link/snippet might put in the
// URL.
export function onRouterTransitionStart(url: string, navigationType: string): void {
  let path = url;
  try {
    path = new URL(url, "http://localhost").pathname;
  } catch {
    /* already a path */
  }
  breadcrumb("navigation", navigationType, { path });
}
