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
//
// The SDK (@sentry/nextjs + @sentry/browser, ~the biggest third-party in the client
// bundle) is LAZY-loaded via dynamic import below, so it lands in its own async chunk
// off the hydration critical path. SENTRY_ENABLED is a build-time constant (both
// NEXT_PUBLIC_* are inlined by Next), so webpack DCE drops the import — and the whole
// SDK — from any build with telemetry off: the Playwright test build
// (NEXT_PUBLIC_SENTRY_DISABLED=1) and every DSN-less build.
import { breadcrumb, setSentryClient, setAnalyticsClient } from "@/lib/telemetry";
import { registerLifecycle } from "@/lib/lifecycle";
import { registerInstall } from "@/lib/install-client";
import { resolveSentrySettings } from "@/lib/sentry-config";
import { resolvePosthogSettings } from "@/lib/posthog-config";

// Gate on DSN-PRESENCE (not environment) on purpose: NEXT_PUBLIC_SENTRY_DSN is wired
// for BOTH `production` and `preview` (terraform `prod_preview`), so both keep Sentry
// bundled + enabled; only the test build (NEXT_PUBLIC_SENTRY_DISABLED=1) and DSN-less
// builds (local/CI) tree-shake it out. Do NOT narrow this to VERCEL_ENV==="production"
// — that would silently disable telemetry on preview deploys.
const SENTRY_ENABLED =
  process.env.NEXT_PUBLIC_SENTRY_DISABLED !== "1" && !!process.env.NEXT_PUBLIC_SENTRY_DSN;

if (SENTRY_ENABLED) {
  // NEXT_PUBLIC_* read by direct member access so Next inlines them; the helper
  // decides on/off + environment. Runs in dev, preview and prod (tagged accordingly).
  const settings = resolveSentrySettings({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    disabled: process.env.NEXT_PUBLIC_SENTRY_DISABLED,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
    nodeEnv: process.env.NODE_ENV,
  });
  if (settings) {
    void (async () => {
      const Sentry = await import("@sentry/nextjs");
      // Offline transport lives in the browser SDK: queues events in IndexedDB while
      // offline and flushes on reconnect — without it, errors that happen WHILE
      // disconnected (the ones we most want) are silently dropped.
      const { makeBrowserOfflineTransport, makeFetchTransport } = await import("@sentry/browser");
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
        // Full capture by design (we want to see every request/action/lifecycle event
        // in & out of the app, and prune later as it matures): breadcrumbs are kept as
        // Sentry records them — fetch/xhr URLs are NOT query-stripped, so a saved link
        // or recipient email in a URL will appear. PII capture is consent-gated at login.
      });
      // Wire the loaded+inited SDK into the telemetry seam (adapt to its minimal surface).
      setSentryClient({
        captureException: (e, hint) => Sentry.captureException(e, hint),
        // The seam's breadcrumb `level` is an abstract string ("info"); cast to
        // Sentry's SeverityLevel at the vendor boundary.
        addBreadcrumb: (b) => Sentry.addBreadcrumb(b as Parameters<typeof Sentry.addBreadcrumb>[0]),
        logger: { info: (m, a) => Sentry.logger.info(m, a) },
      });
    })();
  }
}

// ── PostHog (product analytics) ──────────────────────────────────────────────
// Second vendor behind the SAME telemetry seam (AGENTS.md: "product-analytics
// tooling … a deliberate later add behind the same seam"). Gated on the PUBLIC
// per-env project token NEXT_PUBLIC_POSTHOG_KEY (prod→prod / preview→preview /
// local+CI→dev token, injected by Vercel), so a DSN-/key-less build tree-shakes the
// SDK out entirely — same pattern as Sentry. Lazily imported so posthog-js lands in
// its own async chunk off the hydration critical path. Independent of Sentry: either
// vendor can be on or off. Do NOT narrow the gate to VERCEL_ENV==="production".
const POSTHOG_ENABLED =
  process.env.NEXT_PUBLIC_POSTHOG_DISABLED !== "1" && !!process.env.NEXT_PUBLIC_POSTHOG_KEY;

if (POSTHOG_ENABLED) {
  const settings = resolvePosthogSettings({
    key: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    disabled: process.env.NEXT_PUBLIC_POSTHOG_DISABLED,
  });
  if (settings) {
    void (async () => {
      const { default: posthog } = await import("posthog-js");
      posthog.init(settings.key, {
        api_host: settings.host,
        // PRIVACY — this app handles user reading content, so autocapture is OFF:
        // no DOM-text/click scraping (that would send passage text), no manual
        // pageviews (the instant-overlay app puts snippet ids in the URL — we emit
        // explicit product events instead), and NO session recording ever.
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
        // Honour Do-Not-Track, and only build a person profile once we explicitly
        // identify (with the internal user UUID — never email/name). Anonymous
        // visitors get no persisted profile.
        respect_dnt: true,
        person_profiles: "identified_only",
      });
      // Adapt PostHog to the seam's minimal AnalyticsClient surface. Bind so the
      // methods keep PostHog's `this`.
      setAnalyticsClient({
        capture: (event, props) => posthog.capture(event, props),
        identify: (distinctId) => posthog.identify(distinctId),
        reset: () => posthog.reset(),
      });
    })();
  }
}

// Lifecycle + connectivity instrumentation runs regardless of Sentry DSN — the
// product events still flow to Vercel, and the seam no-ops cleanly if neither
// vendor is configured.
registerLifecycle();

// Capture beforeinstallprompt + appinstalled before React mounts — the event
// fires early and once, so the listener must be attached at instrumentation time.
registerInstall();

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
