---
name: ui-preview
description: This skill should be used when the user wants a "fast UI preview", a "preview link without waiting for CI", to "validate a big UI feature on my phone", to "publish a preview of this branch", or otherwise wants to share the CURRENT branch's UI as an openable link quickly — without the full CI→Vercel deploy round-trip. Builds a high-fidelity static SNAPSHOT, uploads it to the ui-previews GCS bucket, and returns an authed link. Instruments Sentry as environment=ui_preview so the publisher can read the user's interactions in the logs.
allowed-tools: [Bash, Read, Skill]
---

# UI Preview (fast static snapshot → GCS → authed link)

Publish a UI-only preview of the **current branch** to the
`gs://reader-app-496702-ui-previews` bucket and hand the user an authed link they can
open on a phone/browser — in ~4 minutes, with no CI or Vercel deploy.

## What this is (and is NOT)

This app is SSR / route-handler heavy and **cannot be statically exported**
(`output: 'export'` fails on the 25 `/api/*` route handlers + the `force-dynamic` auth
guard — proven, see the PR that introduced this skill). A GCS bucket serves **static
bytes only**. So this does **not** deploy the app — it publishes a high-fidelity static
**SNAPSHOT**:

- ✅ Real chrome, layout, design system, fonts, reading view, and all **visual** states
  render faithfully.
- ✅ Lists/reading view show **real content** — captured from a seeded local DB at
  publish time and replayed client-side by an injected fetch-shim.
- ✅ Client-side tab navigation works (SPA routing after first load).
- ✅ Your interactions generate **Sentry logs** in `environment=ui_preview` (page views,
  web vitals, click/nav breadcrumbs, errors, and any failed mutation fetch).
- ❌ **Live backend actions do NOT work** (no server): saving a link, TTS playback,
  reordering, sharing. They fail to the network and surface in the ui_preview Sentry
  stream — which is often exactly the signal you want.

For TRUE interactivity you need a real deploy (Vercel preview) or the SPA/SSR rework the
`responsiveness` worker is evaluating. This skill is for fast *visual/UX* iteration.

## Prerequisites

1. A local Supabase stack with `.env.local` populated:
   ```bash
   /start-supabase
   ```
2. The VM service account (`claude-vps@…`, your native identity) already has
   `roles/storage.objectAdmin` on the bucket — no key needed.

(No headless browser needed — capture is plain `fetch` of the SSR HTML.)

## Run it

```bash
node scripts/ui-preview/publish.mjs
```

Optional flags:

- `--id <slug>` — preview prefix (default: `<branch>-<shortsha>`). One prefix per
  preview; the single bucket holds them all.
- `--routes /a,/b,/c` — routes to capture (default: home, snippets, shared, archive,
  settings, login, and a seeded reading view).
- `--port <n>` — local server port for the crawl (default 4477).
- `--skip-build` — reuse the last `.next` build (only safe if the assetPrefix is
  unchanged, i.e. same `--id`).
- `--keep` — leave the local `next start` server running after publish.

The script prints **authed links** of the form:

```
https://storage.cloud.google.com/reader-app-496702-ui-previews/previews/<id>/index.html
```

Paste these to the user **verbatim**. They enforce IAM via the viewer's Google session
(granted to `willianscfa@gmail.com` and `lucenaleticia10@gmail.com`) — every sub-asset
loads through the same session, which is why a per-object **signed URL is the WRONG tool
here** (it signs one object; the relative sub-assets would 403). Previews auto-delete
after 1 day (bucket lifecycle).

## Reading the user's interactions

After the user opens and uses the preview:

```
/sentry-logs --env ui_preview
```

(Sentry is wired with the public `NEXT_PUBLIC_SENTRY_DSN`; the snapshot build sets
`NEXT_PUBLIC_SENTRY_ENVIRONMENT=ui_preview`, so these events sit in their own stream.)

## How it works (for maintainers)

1. **Build** with `UI_PREVIEW_ASSET_PREFIX=https://storage.cloud.google.com/<bucket>/previews/<id>`
   (`next.config.ts` maps it to a fully-qualified `assetPrefix`). This bakes that absolute
   https URL into both the HTML asset tags AND the webpack runtime publicPath, so every
   `/_next/*` URL resolves unambiguously on the bucket — the one part that MUST be
   build-time. A root-absolute `/bucket/...` path (e.g. `basePath`) silently fails to APPLY
   css/js on `storage.cloud.google.com`, which is why this is a full URL, not a path. Also
   bakes `DISABLE_AUTH=true` + Sentry `ui_preview`. Every non-preview build (dev/CI/Vercel)
   is unchanged — the var is only set here.
2. **Seed** demo items + a fixed-id demo passage for `test-user`.
3. **`next start`** the prod build (routes at root; assetPrefix only rewrites asset URLs)
   against the local seeded stack.
4. **Capture**: fetch the API GET responses (for the shim), then fetch each route's
   pre-hydration SSR HTML and inject `scripts/ui-preview/preview-fetch-shim.js` +
   the captured fixtures into `<head>`. The app fetches `/api/*` root-relative, so on the
   static host those 404 → the shim replays the captured JSON so content renders.
   Mutations pass through to the network → Sentry.
5. **Mirror** `.next/static` → `_next/static` and `public/*` into the output tree.
6. **Upload** the tree to `gs://reader-app-496702-ui-previews/previews/<id>/` via
   `gcloud storage rsync -r`.

## Cleanup

Old previews self-delete after 1 day. To remove one immediately:

```bash
gcloud storage rm -r gs://reader-app-496702-ui-previews/previews/<id>
```

## Typical chain

`/start-supabase` → `node scripts/ui-preview/publish.mjs` → paste link → user interacts →
`/sentry-logs --env ui_preview`.
