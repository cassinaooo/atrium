# Landing page: architecture, deploy & reproducibility

The marketing landing page (atriumreader.com) and the app (atriumreader.com/app)
are **separate bundles in one repo, one domain**: the landing never ships app
JS, the app never ships the landing. This doc is the map — who serves what, how
each piece deploys, how to rebuild every artifact from scratch, and the one-time
operator steps.

## Routing map (who serves what)

```
atriumreader.com          DNS/domain: attached to the reader-app Vercel project
│                          (terraform/domains.tf — unchanged by this work)
│
├── /                     reader-app next.config.ts routes the apex:
│     · session cookie?   → 307 redirect to /app   (logged-in users skip the pitch)
│     · otherwise         → rewrite (proxy) to the atrium-landing project
├── /media/*, /robots.txt, → rewrite to atrium-landing       (landing assets)
│   /analytics.js,           (each landing asset must be listed — the apex is
│   /share-cta.js             served by reader-app, so only proxied paths resolve)
│                             EXCEPTION: the demo VIDEOS do not use these proxied
│                             paths — index.html points <source> at the landing
│                             origin directly (see the video-delivery gotcha below)
│
├── /app/**               the Next.js app itself (basePath "/app")
│     · /app/api/**       all API routes
│     · /app/sw.js, /app/manifest.json, /app/icons/*  (PWA, scope /app)
│
└── legacy pre-/app paths → redirected into /app:
      · /api/:path*       → 308 /app/api/:path*   ← ALSO the OAuth callback
      ·                     bridge: AUTH_REDIRECT_PROXY_URL (…/api/auth) stays
      ·                     registered in the Google console; the 308 carries
      ·                     the callback (query intact) to the moved handler.
      · /login /snippets/* /shared /archive /settings → 307 /app/…
        (old share links, bookmarks, installed-PWA start_urls)
```

Sign-out (`signOutAction`) redirects to `/` — cookie now cleared, so the apex
serves the landing. Sign-in lands on `/app`.

- **`src/lib/base-path.ts`** is the ONE seam for URLs Next does not auto-prefix
  (raw `fetch`, audio src, `history.pushState`, `serviceWorker.register`).
  `apiFetch` applies it to every same-origin API call; unit tests run with an
  empty base path so their expectations stay bare.
- The apex rewrite defaults ON only on Vercel (`LANDING_ORIGIN`, overridable,
  `""` disables) — local dev and CI are hermetic and `/` 404s there. Nothing
  local ever requests `/`.

## The landing project

- **Source:** `landing/` — one hand-written `index.html` (inline CSS + two
  deferred scripts: `analytics.js`, the self-hosted privacy-locked PostHog
  loader, and `share-cta.js`, which swaps the CTA to "Read: {Title}" when a
  signed-out share-link opener warm-lands here — it resolves the title by short
  id from the same-origin app API `GET /app/api/share-title` (short id = token;
  titles aren't sensitive)), `media/` (demo video, poster, VTT captions, fonts,
  mark), `vercel.json` (security headers + cache), `robots.txt`. Both scripts
  are proxied at the apex (see the map above); `analytics.js`'s CSP grants the
  PostHog hosts. NB the `share-cta.js` title fetch is same-origin: it works at
  the real apex (which serves both landing + `/app/api`), not on the landing
  project's standalone preview.
- **Vercel project:** `atrium-landing` (terraform/landing.tf), root directory
  `landing`, no framework, git-connected to this repo. `ignore_command` skips
  builds unless `landing/` changed, so app pushes don't redeploy it (and vice
  versa: the app project ignores nothing new — landing files don't affect its
  build).
- **No domain of its own** — reachable only through the apex rewrite (and its
  own `*.vercel.app` URL for previewing).
- Copy is the locked prototype in `docs/landing-page.md`; voice rules in the
  PR #178 thread. Design tokens mirror `src/app/globals.css`
  (`--paper/--ink/--accent/--rule`) with self-hosted Source Serif 4 latin
  subsets (`landing/media/fonts/`, fetched once from Google Fonts).
- Accessibility: semantic landmarks, one `h1`, `:focus-visible` ring,
  `prefers-reduced-motion` respected, captions `<track>` on the demo video,
  and the braille row carries an `sr-only` transcription (the joke: sighted
  visitors get dots, screen readers get the real pitch).

## Rebuilding the demo video (fully reproducible)

Requires: local Supabase up, prod app server on :3000 with `DISABLE_AUTH=true`,
Xvfb, and the static ffmpeg at `~/tools/ffmpeg-*-static/` (johnvansickle build —
the Playwright-bundled ffmpeg has no filters/x264).

```bash
node scripts/landing-demo/record-patio11.mjs      # 1× draft take (~70s)
node scripts/landing-demo/produce-patio11.mjs     # cut + mix + encode (~3s draft)

FINAL=1 node scripts/landing-demo/record-patio11.mjs   # 3× take via Xvfb+x11grab
FINAL=1 node scripts/landing-demo/produce-patio11.mjs  # shippable mp4 (~4min)
```

- `record` wipes + seeds the test user, records a headed Chromium on Xvfb
  (Playwright's own recorder caps at CSS-px resolution — hence the screen
  grab), and writes `marks.json` (red-flash time calibration, tap times, TTS
  start, start segment).
- `produce` accelerates the pre-app half 2×, mixes the passage's REAL TTS
  audio (same content-addressed cache), the sampled tap
  (`scripts/landing-demo/assets/tap.wav`, peaks ≈ −19 dB), and the ambience
  bed (`MUSIC=/path/to.mp3`, from `MUSIC_FROM` seconds, default 2:00 — music
  fades to zero under the narration and swells back for the tagline drop).
- Mix-only iterations: re-run `produce` alone — same take, new mix.
- Landing web encode (what `landing/media/patio11-demo.mp4` is):

```bash
FF=~/tools/ffmpeg-*-static/ffmpeg
$FF -i /tmp/landing-demo/patio11-demo.mp4 -vf "scale=786:-2" \
  -c:v libx264 -crf 26 -preset veryfast -pix_fmt yuv420p \
  -c:a aac -b:a 96k -ac 1 -movflags +faststart landing/media/patio11-demo.mp4
$FF -ss 30.5 -i landing/media/patio11-demo.mp4 -frames:v 1 -q:v 7 -update 1 \
  landing/media/patio11-poster.jpg
```

The mock pages the demo records against live at
`public/__test__/landing-demo/` (served by the app under
`/app/__test__/landing-demo/`).

## Operator checklist (one-time)

1. `cd terraform && terraform plan && terraform apply` — creates the
   `atrium-landing` Vercel project (root `landing/`, path-filtered builds,
   production deployment protection off so the apex rewrite can reach it).
2. Trigger the landing's first production deploy: push any change under
   `landing/` to main (or redeploy from the Vercel dashboard).
3. Verify, in order:
   - `https://atrium-landing-willianscfa-3853s-projects.vercel.app/` serves the landing directly (the TEAM-SCOPED URL — bare `atrium-landing.vercel.app` is a squatted third-party site; never target it).
   - `https://atriumreader.com/` serves the landing (rewrite) when logged out.
   - `https://atriumreader.com/` redirects to `/app` with a session cookie.
   - `https://atriumreader.com/app` is the app; sign-in round-trips (the
     `/api/auth` → `/app/api/auth` 308 bridge means the landing move itself
     needed **no Google-console or AUTH_REDIRECT_PROXY_URL change** — verify a
     real login once). NOTE: a later change re-points `AUTH_REDIRECT_PROXY_URL`
     at `https://atriumreader.com/api/auth` so the Google sign-in screen shows
     the brand domain, not the Vercel deploy domain — that one DOES require
     registering the new redirect URI in the console first. See
     [oauth-branding.md](./oauth-branding.md).
   - An installed PWA from before the move still opens (start_url `/` →
     cookie redirect → `/app`), and after one launch its old root-scope SW is
     unregistered (chrome://serviceworker-internals shows only the /app scope).
   - A share notification arrives ONCE (not twice) on a migrated device.
4. No DNS, domain, or secret changes. `LANDING_ORIGIN` only needs setting if
   the landing project is ever renamed.

## PWA migration (installed + new installs)

- **New installs:** manifest scope/start_url are `/app`; the SW registers with
  explicit `{ scope: "/app" }` — the DEFAULT scope of a script at `/app/sw.js`
  is `/app/` which would NOT control `/app` (the start_url) itself. That
  requires the `Service-Worker-Allowed: /app` response header, set in
  next.config.ts.
- **Old installs keep working:** start_url `/` → cookie 307 → `/app` (stays in
  the standalone window — `/app` is inside the old scope `/`); the old
  share-target `POST /api/share` rides the 308 (method-preserving); old
  notification clicks (`/shared`) ride the 307.
- **Double-notification hazard, handled:** the pre-/app root-scope SW never
  updates (SW scripts don't update through redirects) but its push
  subscription would keep firing next to the new one. The layout's register
  script unregisters any root-scope registration once (unregistering also
  kills its push subscription); PushRegistrar then re-syncs a subscription
  under the /app registration on granted permission.
- **Known one-time cost:** offline downloads re-key under `/app/api/*` —
  previously downloaded passages need re-downloading once.

## Gotchas learned building this

- **Playwright `recordVideo` cannot exceed CSS-pixel resolution** (CDP
  screencast emits DIP frames; larger sizes letterbox). High-res capture =
  headed browser on Xvfb + ffmpeg x11grab.
- Next `basePath` does NOT prefix: raw `fetch()`, `navigator.serviceWorker`,
  native `history.pushState`, `MediaMetadata` artwork, `metadata.manifest`,
  or anything inside `public/sw.js` — all routed through `withBase()` /
  spelled out. It DOES prefix `next/link`, router pushes, and built assets.
- Auth.js `basePath` STAYS `/api/auth`: **Next strips its basePath from the
  URL before route handlers run**, so Auth.js sees `/api/auth/*` at runtime —
  setting `/app/api/auth` 400s every auth endpoint (launch-day sign-in
  outage, hotfix PR #184). `pages.error` is browser-facing → `/app/login`.
- The SW shell cache bumped to `reader-shell-v2` (old caches keyed `/`).
- **Never stream range-requested media through the apex proxy rewrite.** The
  app project's edge cache in front of `/media/:path*` does not key on the
  `Range` header and stores a `206 Partial Content` response as the whole
  resource (verified on prod: a `Range: bytes=0-1023` probe followed by a plain
  GET returned `200` + `x-vercel-cache: HIT` + `content-length: 1024`). A video
  pause/resume issues `Range: bytes=N-`, so the first paused playthrough
  poisoned the bare URL for EVERY visitor for `max-age` (a week): resume broke
  AND the video wouldn't load after refresh. Fix: `landing/index.html` points
  video `<source>` at the landing origin absolutely (its native static serving
  handles Range correctly), the landing CSP `media-src` grants that origin, and
  `/media/*` carries `CDN-Cache-Control: no-store` so no shared Vercel cache
  ever stores the (still-proxied) posters/VTT/fonts. Guarded by
  `tests/unit/landing-media-delivery.test.ts`. Preview caveat: landing preview
  deploys reference the PRODUCTION landing origin's videos, so a brand-new
  video only plays on previews after it has deployed to the landing prod.
