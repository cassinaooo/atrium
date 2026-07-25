---
name: project-client-freshness
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: d31b160d-5a66-4f26-a18e-8a4d19a32509
---

PR #143 (branch `feature/client-freshness`, off main) — two prod client-reliability bugs.

**Goal A — new builds reach users without manual "clear site data".**
ROOT CAUSE confirmed: NOT the service worker (`public/sw.js` caches nothing — `fetch`
is a no-op). The app shell HTML pins content-hashed `/_next/static` chunks; a
long-lived PWA/tab session or a **bfcache restore never re-fetches that HTML**, so
cache headers can't reach it. Corroborates [[project-reading-ui-settle]] #129
stale-bundle drift (one client, 3 deploys, inconsistent segments from deterministic code).
FIX: bake deploy id into the client (`next.config.ts` `env.NEXT_PUBLIC_BUILD_ID` =
`VERCEL_DEPLOYMENT_ID || VERCEL_GIT_COMMIT_SHA || "dev"`) + `GET /api/version` (no-store)
reports the LIVE id (`resolveBuildId` prefers runtime `VERCEL_DEPLOYMENT_ID`).
`src/components/VersionWatch.tsx` (root layout) compares running-vs-live on
focus/visibilitychange/**pageshow** (pageshow = the bfcache hook) → one-time
`location.reload()`. Pure `shouldReload(running,latest,alreadyReloadedFor)` in
`src/lib/version-check.ts`; guards: inert when either id is `"dev"`, throttled 30s,
sessionStorage flag keyed to latest id stops reload loops on a flaky /api/version.
Telemetry `app.update_reload`. Rejected SW-postMessage-on-activate (misses bfcache).
No offline caching added; push SW untouched.

**Goal B — OAuth errors must not 500.** `src/auth.ts` set only `pages.signIn`, so a
callback failure (cleared PKCE/state cookie → InvalidCheck/CallbackRouteError) fell back
to default `/api/auth/error` → **500 in prod**. Proven via @auth/core src/index.ts:192:
the error redirect URL is built from `config.pages?.[kind] ?? basePath/error`. FIX: split
config into `src/auth.config.ts` (plain `NextAuthConfig`) + add `pages.error: "/login"`;
Auth.js now 302s to `/login?error=<code>` (a 200 page). Login page maps code via pure
`authErrorMessage()` (`src/lib/auth-error.ts`) → retry banner. InvalidCheck surfaces as
`?error=Configuration` (not client-safe → falls back). Real errors still logged by Auth.js.

**TEST GOTCHA (reusable):** can't import the real next-auth route handler in Vitest —
`next-auth/lib/env.js` does a bare `import "next/server"` (no extension) that Node's
resolver rejects under externalization; `server.deps.inline` did NOT fix it. SOLUTION:
test the split `authConfig` against `@auth/core`'s `Auth(req, cfg)` directly (the engine
NextAuth wraps). Must add `basePath:"/api/auth"` (core defaults to `/auth` → else
`UnknownAction` 400), `trustHost:true`, and `secret` — the 3 bits NextAuth injects at the
framework layer. Then a stale-state callback → 302 `/login?error=Configuration`. See
`tests/integration/api/auth-error.test.ts`.

**CI INFRA NOTE (2026-06-22):** all account workflow runs began failing instantly
(~3-5s, no runner assigned, `steps:[]`) around 00:57-02:50 — a sibling branch
(`feat/live-streaming-tee`) failed identically; runs before that window were green 5m+.
Signature = GitHub Actions **spending-limit/quota exhaustion** (Actions still `enabled`,
billing not PAT-readable). Account-owner action, not a code fix; don't spam re-runs.
