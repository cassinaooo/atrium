import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const CSP = [
  "default-src 'self'",
  // Next.js requires unsafe-inline for hydration chunks; nonces would remove this need
  // but require custom server setup. Acceptable trade-off for MVP.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  // Audio: same-origin TTS responses + the blob: URLs MediaSource (MSE) uses.
  "media-src 'self' blob:",
  // Client egress (direct-to-vendor):
  //  • https://*.supabase.co — Supabase REST/auth (incl. /api/realtime/token's
  //    downstream) over HTTP.
  //  • wss://*.supabase.co — the Supabase REALTIME WebSocket
  //    (wss://<ref>.supabase.co/realtime/v1/websocket). CSP treats `https:` and `wss:`
  //    as DISTINCT schemes, so the https grant does NOT cover the socket — without the
  //    wss grant the browser blocks the Realtime connection and it fails with
  //    "channel error: transport failure" (the streaming alignment_ready delivery).
  //    Same silent-CSP-block class as the media-src/blob: + sentry gotchas.
  //  • https://*.sentry.io — Sentry ingest + Structured Logs (covers
  //    o*.ingest.sentry.io / .ingest.de.sentry.io).
  // Keep in sync with tests/unit/csp-telemetry.test.ts.
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.sentry.io",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // Off by default; the /perf-profile `bundle` skill sets ANALYZE_SM=1 to emit client
  // source maps so it can attribute bundle bytes to packages. Never on in real builds.
  productionBrowserSourceMaps: process.env.ANALYZE_SM === "1",
  // Client-freshness (see src/lib/version-check.ts): bake the deployment id into the
  // client bundle at build time so a running client can compare itself against the
  // live deployment (/api/version) and reload onto a new build. Per-deploy on Vercel;
  // "dev" locally / on tokenless builds → the freshness check is inert.
  env: {
    NEXT_PUBLIC_BUILD_ID:
      process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "dev",
  },
  images: {
    // Restrict to HTTPS only; no wildcard — images are proxied through Next.js optimizer
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  // Hard-exclude the Sentry SDK from the CLIENT bundle when telemetry is off
  // (NEXT_PUBLIC_SENTRY_DISABLED=1 — the Playwright test build). The lazy `import()`
  // in instrumentation-client.ts is gated so the SDK never *loads*, but webpack still
  // EMITS the async chunk for a dead `import()`; aliasing the packages to `false`
  // resolves them to an empty module so they're truly gone from disk + runtime. Safe
  // because the gated code never executes. Client-only (`!isServer`) — the server
  // bundle keeps Sentry (it's runtime-gated and doesn't affect client page-load).
  webpack(config, { isServer }) {
    if (!isServer && process.env.NEXT_PUBLIC_SENTRY_DISABLED === "1") {
      config.resolve.alias = {
        ...config.resolve.alias,
        "@sentry/nextjs": false,
        "@sentry/browser": false,
      };
    }
    return config;
  },
};

// Source-map upload (so prod/preview stack traces de-minify in Sentry). Gated on
// SENTRY_CI_AUTH_TOKEN: with no token (local dev, CI, contributors) the build is the
// plain config — completely unchanged, no plugin, no upload. On Vercel (token +
// org + project injected for prod+preview) the Sentry build plugin injects debug
// IDs and uploads maps for the matching release. We init Sentry MANUALLY in the
// instrumentation files; this wrapper only does the build-time map upload.
export default process.env.SENTRY_CI_AUTH_TOKEN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_CI_AUTH_TOKEN,
      // Upload confirmed known-good on the first prod deploy (PR #56); kept quiet
      // now so the Sentry plugin's source-map chatter doesn't clutter the build log.
      silent: true,
      // Upload a wider set of client bundles for better stack traces…
      widenClientFileUpload: true,
      // …but don't ship the .map files to users — upload to Sentry then delete.
      sourcemaps: { deleteSourcemapsAfterUpload: true },
      // Don't let the plugin phone home about our build.
      telemetry: false,
    })
  : nextConfig;
