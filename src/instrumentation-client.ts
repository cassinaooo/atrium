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
import { breadcrumb } from "@/lib/telemetry";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
    // Modest tracing sample — perf signal without flooding the free tier.
    tracesSampleRate: 0.1,
    // Anonymous posture: never attach IP/cookies/user identifiers.
    sendDefaultPii: false,
  });
}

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
