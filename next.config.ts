import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const CSP = [
  "default-src 'self'",
  // Next.js requires unsafe-inline for hydration chunks; nonces would remove this need
  // but require custom server setup. Acceptable trade-off for MVP.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  // Audio: same-origin TTS responses + the blob: URLs MediaSource (MSE) uses +
  // the public book reader's pre-rendered clips on GCS (native <audio> fallback
  // plays them directly; the MSE path fetches them — see connect-src).
  "media-src 'self' blob: https://storage.googleapis.com",
  // Client egress (direct-to-vendor):
  //  • https://*.supabase.co — Supabase REST/auth/Storage over HTTP.
  //  • https://*.sentry.io — Sentry ingest + Structured Logs (covers
  //    o*.ingest.sentry.io / .ingest.de.sentry.io).
  //  • https://*.posthog.com — PostHog product-analytics ingest (US Cloud
  //    us.i.posthog.com + us-assets.i.posthog.com). Direct-to-PostHog, so the CSP
  //    MUST allow it or the browser silently blocks capture (same silent-failure
  //    class as the Sentry / media-src blob: grants). NB: ad-blockers (Brave/uBlock)
  //    also block this host — a preview-validation gotcha, NOT a CSP issue.
  // NB: the `wss://*.supabase.co` Realtime-socket grant was removed once the client
  // marker stream (same-origin /clip/markers fetch) replaced the Supabase Realtime
  // delivery (PR5) — no browser opens the Realtime WebSocket anymore.
  // Keep in sync with tests/unit/csp-telemetry.test.ts.
  //  • https://storage.googleapis.com — the book reader's pre-rendered clips +
  //    alignment markers (public GCS bucket); the gapless MSE engine fetch()es
  //    clips, so without this grant book audio silently fails (same class as
  //    the media-src blob: gotcha).
  "connect-src 'self' https://*.supabase.co https://*.sentry.io https://*.posthog.com https://storage.googleapis.com",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  // 'self' + any https: — the MCP connector's OAuth consent page (@mcpauth/auth,
  // /app/api/oauth/authorize) submits a form that the server 302-redirects to the
  // registered CLIENT's callback (e.g. https://claude.ai/api/mcp/auth_callback).
  // Browsers enforce `form-action` across that redirect chain, so a strict
  // `'self'` silently BLOCKS the redirect — the user's browser hangs after "Allow"
  // and the assistant never receives the auth code (nothing reaches /token). An
  // authorization server must let the consent form reach arbitrary registered
  // (https) client callbacks. Guarded by tests/unit/csp-telemetry.test.ts.
  "form-action 'self' https:",
].join("; ");

// The app lives under /app; the apex ("/") of atriumreader.com is the static
// landing page, deployed as its OWN Vercel project (separate bundle — the
// landing never ships app JS and the app never ships the landing). This
// project keeps the domain and routes the apex:
//   • "/" + session cookie      → redirect to /app (logged-in users skip the pitch)
//   • "/" + landing asset paths → rewrite (proxy) to the landing deployment
//   • legacy pre-/app paths     → redirect into /app (installed PWAs, old links,
//     and the Google OAuth callback registered via AUTH_REDIRECT_PROXY_URL —
//     the /api/:path* 308 keeps the console-registered redirect URI working)
// See docs/landing-page-deploy.md.
const BASE_PATH = "/app";
// The landing project's stable production URL. Defaults ON only on Vercel;
// local dev / CI have no landing to proxy to, so the apex rewrite is disabled
// there (hermetic — nothing local ever requests "/"). Override with
// LANDING_ORIGIN ("" disables anywhere).
// NB: the TEAM-SCOPED project URL, NOT atrium-landing.vercel.app — bare
// <project>.vercel.app subdomains are global and that one is squatted by an
// unrelated third-party site (which the apex briefly proxied on launch day).
// Only ever point this at a URL we own.
const LANDING_ORIGIN =
  process.env.LANDING_ORIGIN ??
  (process.env.VERCEL
    ? "https://atrium-landing-willianscfa-3853s-projects.vercel.app"
    : "");

const nextConfig: NextConfig = {
  basePath: BASE_PATH,
  // The agents/v1 routes read the user-facing Agent Skills from skills/ at
  // request time (get_started inlines SKILL.md; the skills routes serve the
  // raw files). Vercel's file tracing can't see those dynamic reads, so
  // include the directory explicitly or the deployed functions 404.
  outputFileTracingIncludes: {
    // The public book reader renders from a committed manifest read with fs at
    // request time — trace it in or the deployed route 404s the file.
    "/books/translations/historyes-of-troye": ["./content/books/**/*"],
    "/api/agents/v1/[transport]": ["./skills/**/*"],
    "/api/agents/v1/skills": ["./skills/**/*"],
    "/api/agents/v1/skills/[skill]/[...path]": ["./skills/**/*"],
  },
  // @mcpauth/auth (the MCP connector's OAuth authorization server, see
  // docs/mcp-connector.md) ships a `development` export condition pointing at raw
  // .ts source; Next picks it in dev and webpack can't parse the TS. Transpiling
  // the package makes both dev and prod builds handle it.
  transpilePackages: ["@mcpauth/auth"],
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
    // Single source for src/lib/base-path.ts (withBase) — inlined client+server.
    NEXT_PUBLIC_BASE_PATH: BASE_PATH,
  },
  async redirects() {
    return [
      // Logged-in users hitting the apex go straight into the app. (Cookie name
      // is Auth.js v5's; __Secure- prefix on HTTPS.) Logged-out falls through
      // to the landing rewrite below.
      ...["authjs.session-token", "__Secure-authjs.session-token"].map((key) => ({
        source: "/",
        has: [{ type: "cookie" as const, key }],
        destination: BASE_PATH,
        basePath: false as const,
        permanent: false,
      })),
      // Legacy paths from before the /app move: old share links, bookmarks,
      // installed-PWA start_urls, and any stale client still calling root APIs.
      // 308 (permanent:true & method-preserving) for APIs — this is also what
      // keeps the Google-registered OAuth callback (AUTH_REDIRECT_PROXY_URL →
      // /api/auth/*) landing on the moved handler without a console change.
      {
        source: "/api/:path*",
        destination: `${BASE_PATH}/api/:path*`,
        basePath: false as const,
        permanent: true,
      },
      ...["/login", "/archive", "/settings", "/passages/:path*", "/inbox"].map(
        (source) => ({
          source,
          destination: `${BASE_PATH}${source}`,
          basePath: false as const,
          permanent: false,
        }),
      ),
      // Short shareable routes — the whole point is links WITHOUT /app:
      // atrm.app/i/<short> (inbox/share) and atrm.app/p/<short> (passage).
      // Query strings survive redirects, so attribution params ride along.
      ...["/i/:path*", "/i", "/p/:path*"].map((source) => ({
        source,
        destination: `${BASE_PATH}${source}`,
        basePath: false as const,
        permanent: false,
      })),
      // Legacy pre-rename paths at the apex go straight to the new homes
      // (single hop, not via the in-app legacy redirects below).
      {
        source: "/snippets/:path*",
        destination: `${BASE_PATH}/passages/:path*`,
        basePath: false as const,
        permanent: false,
      },
      {
        source: "/shared",
        destination: `${BASE_PATH}/inbox`,
        basePath: false as const,
        permanent: false,
      },
      // In-app legacy redirects (basePath-scoped): the branding pass renamed
      // Snippets → Passages and the Shared tab → Inbox. Old deep links,
      // bookmarks and installed-PWA share targets keep working. /snippets with
      // no id used to redirect to the merged Collection home; /passages (bare)
      // does the same.
      { source: "/snippets/:path+", destination: "/passages/:path+", permanent: true },
      { source: "/snippets", destination: "/", permanent: true },
      { source: "/shared", destination: "/inbox", permanent: true },
      { source: "/passages", destination: "/", permanent: false },
      // Shorthands: /p/<id-or-short> → the passage; /i → the inbox. (/i/<short>
      // is a real route — the shared-passage deep link.)
      { source: "/p/:id", destination: "/passages/:id", permanent: false },
      { source: "/i", destination: "/inbox", permanent: false },
      // Clean canonical URLs for the legal documents. The pages live in the app
      // (/app/privacy, /app/terms), but the bare apex paths are what we hand to
      // Google's OAuth consent screen and link from the landing homepage, so
      // atriumreader.com/privacy and /terms must resolve. Redirect them into the
      // app (permanent — these are the stable public URLs). Guarded by
      // tests/unit/legal.test.ts.
      ...["/privacy", "/terms"].map((source) => ({
        source,
        destination: `${BASE_PATH}${source}`,
        basePath: false as const,
        permanent: true,
      })),
      // Public book reader — the shareable URL is the bare apex
      // (atriumreader.com/books/…, and atrm.app/books/… via the domain-level
      // redirect). Same pattern as /privacy: a same-app rewrite from outside
      // the basePath is rejected by Next ("invalid external rewrite"), so the
      // apex path 308s into the /app route. Guarded by tests/unit/books.test.ts.
      {
        source: "/books/:path*",
        destination: `${BASE_PATH}/books/:path*`,
        basePath: false as const,
        permanent: true,
      },
    ];
  },
  async rewrites() {
    if (!LANDING_ORIGIN) return [];
    return [
      // The apex and the landing page's assets proxy to the landing project.
      { source: "/", destination: `${LANDING_ORIGIN}/`, basePath: false },
      {
        source: "/media/:path*",
        destination: `${LANDING_ORIGIN}/media/:path*`,
        basePath: false,
      },
      {
        source: "/robots.txt",
        destination: `${LANDING_ORIGIN}/robots.txt`,
        basePath: false,
      },
      {
        // The landing's self-hosted PostHog loader. Like /media + /robots.txt, the
        // apex is served by THIS app project, so a landing asset only resolves if it's
        // explicitly proxied to the landing origin — otherwise /analytics.js 404s and
        // the landing's <script src="/analytics.js"> silently fails (no analytics, plus
        // a console 404 on every visit). Keep in step with landing/index.html.
        source: "/analytics.js",
        destination: `${LANDING_ORIGIN}/analytics.js`,
        basePath: false,
      },
      {
        // The landing's "Read: {Title}" share-CTA script — same apex-proxy rule
        // as /analytics.js: unlisted, it 404s and the swap silently no-ops.
        // Keep in step with landing/index.html.
        source: "/share-cta.js",
        destination: `${LANDING_ORIGIN}/share-cta.js`,
        basePath: false,
      },
    ];
  },
  images: {
    // Restrict to HTTPS only; no wildcard — images are proxied through Next.js optimizer
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
  async headers() {
    return [
      {
        // The SW must control "/app" itself (the start_url), not just "/app/…" —
        // a script at /app/sw.js defaults to scope "/app/", and widening above
        // the script directory requires this header. (source is basePath-prefixed.)
        source: "/sw.js",
        headers: [{ key: "Service-Worker-Allowed", value: "/app" }],
      },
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
    // Same treatment for posthog-js: drop the dead async chunk from the client when
    // product analytics is off (the Playwright test build sets POSTHOG_DISABLED=1, and
    // any key-less build). The lazy import() in instrumentation-client.ts is gated, but
    // webpack still emits the chunk otherwise.
    if (!isServer && process.env.NEXT_PUBLIC_POSTHOG_DISABLED === "1") {
      config.resolve.alias = {
        ...config.resolve.alias,
        "posthog-js": false,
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
