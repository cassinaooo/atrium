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
  // Client telemetry egress (direct-to-vendor): Sentry ingest + Structured Logs
  // (*.sentry.io covers o*.ingest.sentry.io / .ingest.de.sentry.io). Without this
  // the SDK is silently CSP-blocked (same class of bug as the media-src/blob:
  // gotcha). Keep in sync with tests/unit/csp-telemetry.test.ts.
  "connect-src 'self' https://*.supabase.co https://*.sentry.io",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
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
  // TEST_BUILD=1 (CI Playwright build only) skips JS minification: those bundles are
  // never shipped — the prod test server just needs working code — and minify is a big
  // chunk of the non-cacheable build time. NEVER set in a deployed build (Vercel),
  // where minification stays on.
  webpack(config) {
    if (process.env.TEST_BUILD === "1") {
      config.optimization = { ...config.optimization, minimize: false };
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
