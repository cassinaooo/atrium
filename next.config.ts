import type { NextConfig } from "next";

const CSP = [
  "default-src 'self'",
  // Next.js requires unsafe-inline for hydration chunks; nonces would remove this need
  // but require custom server setup. Acceptable trade-off for MVP.
  // va.vercel-scripts.com: the Vercel Analytics beacon script (loaded from there
  // off-Vercel; on Vercel it's proxied same-origin).
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  // Audio: same-origin TTS responses + the blob: URLs MediaSource (MSE) uses.
  "media-src 'self' blob:",
  // Client telemetry egress (direct-to-vendor): Sentry ingest (*.sentry.io covers
  // o*.ingest.sentry.io / .ingest.de.sentry.io) + Vercel Analytics/Speed Insights.
  // Without these the SDKs are silently CSP-blocked (same class of bug as the
  // media-src/blob: gotcha). Keep in sync with tests/unit/csp-telemetry.test.ts.
  "connect-src 'self' https://*.supabase.co https://*.sentry.io https://*.vercel-insights.com https://va.vercel-scripts.com",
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
};

export default nextConfig;
