---
name: project-posthog-analytics
description: PostHog product analytics wired as a second vendor behind the existing telemetry seam
metadata: 
  node_type: memory
  type: project
  originSessionId: ac2f0e85-c801-4879-84de-eda7327d0307
---

PostHog product analytics (funnels/retention) added as the SECOND vendor behind the
SAME client telemetry seam (`src/lib/telemetry.ts`) — the "deliberate later add" that
[[project-client-instrumentation]] anticipated. Branch `feature/posthog-analytics`.

Key design (so it doesn't drift):
- `trackEvent` fans EVERY event to Sentry, but only a curated `PRODUCT_ANALYTICS_EVENTS`
  allowlist (Set in telemetry.ts) to PostHog. Diagnostics (`audio.*`/`align.*`/`seek.*`/
  `scrub.*`/`sr.probe`/`web_vital`) are Sentry-only — adding to the Set is the ONE step
  to promote an event to a product metric. Two NEW events added: `reader.opened`
  (overlay + cold route), `reading.completed` (PlayerProvider onEnded at last track).
- Client init in `instrumentation-client.ts`: lazy `import("posthog-js")`, PRIVACY-LOCKED
  (`autocapture:false`, `capture_pageview:false`, `disable_session_recording`, `respect_dnt`,
  `person_profiles:'identified_only'`) → `setAnalyticsClient`. Gated on `NEXT_PUBLIC_POSTHOG_KEY`
  build-time constant, aliased to `false` in next.config when `NEXT_PUBLIC_POSTHOG_DISABLED=1`
  (Playwright sets it + `POSTHOG_DISABLED`).
- Identify by INTERNAL user UUID only (non-PII): root layout is now `async` + `auth()` →
  `PostHogIdentifier` → `identifyUser`. pending-identify applied on setAnalyticsClient (races
  lazy load). NO email/name person props. PII-bearing seam paths (`captureRequestFailure`,
  breadcrumbs) stay Sentry-only.
- SERVER events (ad-blocker-proof, client-invisible): `src/lib/telemetry-server.ts`
  (posthog-node, flush-per-call) fires `share.received` + `push.sent` on the shares POST route,
  keyed on recipient id. `sendShareNotificationToUser` now RETURNS a `PushSendResult` summary
  (was void) so push.sent carries delivery counts.
- Token-by-env NOT branched in code: Vercel injects prod/preview/dev token into
  `NEXT_PUBLIC_POSTHOG_KEY` per target (plain per-env vars via terraform `posthog_key_*`
  count-gated, NOT Secret Manager — tokens are PUBLIC phc_). US Cloud. CSP `connect-src`
  needs `*.posthog.com` (guarded by csp-telemetry.test).
- Verified end-to-end: sent captures to Atrium Dev project (id <posthog-project-id>) + read back via agent
  key (HogQL query API `us.posthog.com/api/projects/<id>/query/`, Bearer phx_) — ingestion
  lag ~1-2 min. Operator env `.posthog-operator.env` (gitignored) holds public tokens + agent
  keys (DEV_PREVIEW full, PROD read-only).

**Landing page** (same PR #203): `landing/` is a SEPARATE zero-JS static Vercel project
(`index.html` + `vercel.json`, no build). Instrumented via `landing/analytics.js`
(self-hosted, NOT inline → CSP stays tight: `script-src 'self' https://us-assets.i.posthog.com`,
`connect-src` adds `us.i.posthog.com` + `us-assets`; was `script-src 'none'`). Same-origin
with `/app` (both atriumreader.com) → anonymous landing distinct_id stitches to the app's
`identify(userId)` after login = one funnel. Uses the SAME public PROD token; **gated on
`hostname==='atriumreader.com'`** so preview/localhost don't hit prod. Privacy-locked
(autocapture off, no recording, respect_dnt, identified_only). Only custom event:
`landing.cta_clicked` (location=hero|footer); `capture_pageview` stays on. The vendored
PostHog loader snippet is wrapped in `/* eslint-disable */`. Verified landing.cta_clicked
lands in Atrium Prod (read via read-only prod agent key). NOTE: prod agent key is
READ-ONLY (can query, can't write); verifying landing meant sending 1 synthetic event to
the prod project via the public capture token.

**DEPLOY GOTCHA (PR #205, caught by following the deploy):** a new landing asset at the
apex (`/analytics.js`) 404'd because atriumreader.com is served by the reader-app project,
which proxies ONLY an explicit allowlist to the landing origin (`/`, `/media/:path*`,
`/robots.txt`). Any NEW landing file needs its own `rewrites()` entry in `next.config.ts`
(+ the map in docs/landing-page-deploy.md). `/media/*` works only because it's listed.

**BUILD-TIME KEY GOTCHA:** `NEXT_PUBLIC_POSTHOG_KEY` is build-time inlined. If the token is
wired to Vercel env AFTER the app was built (e.g. tokens supplied in a later infra-only PR
whose Release SKIPS the app deploy), the live app has NO key baked in → analytics inert
until the next APP redeploy. Supplying the token must be paired with an app rebuild.

**Brave/ad-blocker GOTCHA:** Brave Shields + uBlock block `*.posthog.com` AND `*.sentry.io`
→ analytics silently vanish while validating a preview. Test Shields-down / plain Chrome.

**Ingestion lag:** PostHog Cloud events take ~1-2 min to become queryable via the HogQL
query API — a read-back poll needs a >2min window, not 90s.
