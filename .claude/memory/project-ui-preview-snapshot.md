---
name: project-ui-preview-snapshot
description: /ui-preview skill — fast static-snapshot preview of a branch to a GCS bucket without a CI/Vercel deploy; how it works + the SSR/exportability findings
metadata: 
  node_type: memory
  type: project
  originSessionId: d27d9b9b-6e3c-4110-a0e3-33c131f9b733
---

PR #162 (`feat/ui-preview-snapshot`): a `/ui-preview` skill + `scripts/ui-preview/publish.mjs`
to publish a UI-only preview of the current branch to `gs://reader-app-496702-ui-previews`
and return an authed link — ~4 min, no CI→Vercel round-trip. For fast VISUAL/UX iteration.

**Make-or-break finding: the app CANNOT be statically exported.** `output:'export'` →
`next build` fails: `export const dynamic="force-static"/revalidate not configured on
route "/api/auth/[...nextauth]" with "output: export"`. Causes: 25 dynamic `/api/*` route
handlers + `force-dynamic` auth guard in `(tabs)/layout.tsx` + request-time Server
Components/direct-pg. A GCS bucket serves static bytes only → true interactivity is
impossible for the current shape (SSR-vs-SPA is the `responsiveness` worker's call).

**So it's a SNAPSHOT, not a deploy:**
- Build with `UI_PREVIEW_ASSET_PREFIX` → a FULLY-QUALIFIED `assetPrefix`
  (`https://storage.cloud.google.com/<bucket>/previews/<id>`) in next.config.ts (GATED —
  every non-preview build is byte-identical; only publish.mjs sets it). **CRITICAL GOTCHA:
  do NOT use `basePath` (root-absolute `/<bucket>/...` paths) — on the authenticated
  storage.cloud.google.com endpoint those silently FAIL TO APPLY css/js (page renders
  UNSTYLED) even though the objects serve fine with correct MIME. A fully-qualified https
  assetPrefix resolves unambiguously (baked into HTML asset tags AND webpack runtime
  publicPath).** Routes stay at root (fine for a client-rendered visual snapshot). The
  app's hardcoded `fetch('/api/…')` is root-relative (assetPrefix doesn't prefix fetch) →
  404 on the static host → handled by a fetch-shim.
- `preview-fetch-shim.js` injected into each captured SSR HTML replays API GET responses
  (captured during the crawl) keyed by root pathname; everything else (Sentry, _next,
  MUTATIONS) passes through to the network → mutations 404 and surface in Sentry.
- Sentry: build with `NEXT_PUBLIC_SENTRY_ENVIRONMENT=ui_preview` + the real DSN +
  `NEXT_PUBLIC_SENTRY_DISABLED` unset → events land in the `ui_preview` env, readable via
  `/sentry-logs --env ui_preview`. Confirmed live (web_vital + ingest 200s).
- Capture is plain Node `fetch` of SSR HTML (NOT Playwright — `networkidle` hangs on
  polling pages like /shared; pre-hydration SSR HTML is also what we want so the shim
  drives hydration cleanly). Mirror `.next/static`→`_next/static` + `public/*`, then
  `gcloud storage rsync -r` to `previews/<id>/`.

**GOTCHAS:**
- `next build` MUST use `--webpack` (it's `npm run build`). Plain `npx next build` uses
  Turbopack (Next 16 default) → fails on the favicon.ico decode AND the webpack-config
  conflict. Turbopack-only; the webpack build is clean.
- Sharing = IAM-session `storage.cloud.google.com/<bucket>/<path>/index.html` links (read
  access granted to willianscfa@ + lucenaleticia10@), NOT a signed URL — a signed URL
  signs ONE object so relative sub-assets 403. Reuse the screenshot-transfer *seam*
  (upload to a bucket) but not its signed-URL primitive. See [[feedback-pr-preview-url]].
- `NEXT_PUBLIC_SENTRY_DSN` is PUBLIC — extract from the prod client bundle
  (`reader-app-six-tau.vercel.app`); claude-vps has NO Secret Manager read for it
  (only `SENTRY_DEBUG_TOKEN`/`SENTRY_CI_AUTH_TOKEN`).
- `gcloud storage rm -r` is DENY-LISTED — can't scrub the bucket manually; the bucket's
  1-day auto-delete lifecycle clears previews + scratch.
- Bucket: private, uniform access, public-access-prevention, 1-day lifecycle; VM SA has
  objectAdmin (write needs no key). One prefix per preview (`previews/<id>`).
- `.ui-preview-out/` (build output) is gitignored AND added to eslint.config.mjs ignores
  (else 70 minified-chunk lint errors).
- **CSS inlined into each page's HTML** (`<link>`→`<style>`). On storage.cloud.google.com a
  CSS `<link>` SUBRESOURCE silently fails to APPLY (page renders unstyled) even with a
  fully-qualified assetPrefix + correct MIME — inlining makes styling unconditional. The
  fix history: root-absolute basePath → unstyled; full-URL assetPrefix → STILL unstyled;
  inline `<style>` → styled. So: just inline the CSS; don't trust CSS-as-subresource on
  that endpoint. (JS still loads as subresources and works — only CSS application was the
  problem.)
- **publish.mjs self-kill bug (fixed):** `stopServer` did `kill -9 $(lsof -t -i :PORT)`,
  but `lsof -i :PORT` ALSO lists the publisher's own CLIENT sockets to the server (the
  capture fetches) → it SIGKILLed itself (exit 137) in `finally`, right before upload →
  complete local snapshot, silent no-upload/404. Always use `lsof -t -i :PORT -sTCP:LISTEN`
  to reap only the listener.
- Can't reproduce the authed view headlessly: storage.cloud.google.com is cookie-session
  only (rejects `gcloud` Bearer tokens → 302 to accounts.google.com). Verify locally by
  serving the captured HTML + Playwright-intercepting the `https://storage.cloud.google.com/<bucket>/previews/<id>/**`
  asset requests → serve from the local out dir. For a user retest, publish to a FRESH
  `--id` (cache-proof) since GCS objects can be browser-cached and `gcloud storage rm` is
  deny-listed (can't purge; 1-day lifecycle only).

**Re-eval after #161 (instant passage overlay, reading view → client-rendered `ssr:false`):**
export STILL blocked — the blockers are the API route handlers + force-dynamic auth guard,
which are INDEPENDENT of reading-view SSR. Removing SSR from a hot path does NOT make
export viable; don't assume otherwise. Bonus: the more-client-rendered architecture makes
the snapshot BETTER — the instant home→passage overlay now works inside the static preview
(tap a passage → reader opens from the shim-provided snippet data). No publish.mjs changes
needed for the new architecture. See [[project-instant-passage-overlay]].
