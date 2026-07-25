---
name: project-landing-video-delivery
description: Landing demo videos must be DIRECT landing-origin URLs — the apex /media proxy's edge cache poisons on Range requests (PR #226)
metadata:
  type: project
---

**PR #226 (`fix/landing-demo-videos`, 2026-07-15):** landing demo videos broke on
pause/resume and stayed broken after refresh. Root cause: the app project's Vercel
edge cache in front of the `/media/:path*` apex rewrite (proxy → atrium-landing)
**does not key on the `Range` header and stores a `206 Partial Content` as the whole
resource**. One mid-download pause/resume (`Range: bytes=N-`) poisons the bare URL for
`max-age` (a week) for EVERY visitor in that edge region — a plain GET then returns
`200 + x-vercel-cache: HIT + content-length: <slice>` (+ a leftover `content-range`).
Proven by two curls on prod; a tail slice has no moov atom → video never loads again.

**Rules going forward:**
- **Never stream range-requested media (video/audio) through the apex proxy rewrite.**
  Demo `<source>` URLs in `landing/index.html` are ABSOLUTE on the landing project's
  own origin (`https://atrium-landing-willianscfa-3853s-projects.vercel.app` — the
  team-scoped URL, same constant as `LANDING_ORIGIN` in next.config.ts); its native
  static serving handles Range correctly. Landing CSP `media-src` grants that origin.
  Guarded by `tests/unit/landing-media-delivery.test.ts` (also anti-drift vs
  `LANDING_ORIGIN`).
- `/media/*` additionally serves `CDN-Cache-Control: no-store` (shared caches only;
  browsers ignore it, so `max-age=604800` browser caching stays) so the still-proxied
  posters/VTT/fonts can never be shared-cache-poisoned.
- **Un-poisoning:** poisoned proxy entries die on any app-project deploy, or age out
  in ≤7 days; the HTML fix orphans them instantly (different URLs). There is no
  manual purge available to agents (deploys are operator-approved).
- **Preview caveat:** landing previews reference the PROD landing origin's videos —
  a brand-new video plays on previews only after it reaches landing prod.
- Debug pattern: `curl -H "Range: bytes=0-1023" <url>` then plain `curl <url>` — a
  1 KB `HIT` on the second means the poisoning class is back.
- Repro/verify gotchas: a wedged `<video>`'s `play()` promise never settles (don't
  await it in Playwright evaluate); headless Chromium screenshots render playing
  `<video>` frames black under DPR 0.5 (Xvfb-less) — assert on element diagnostics
  (`currentTime`/`readyState`/`networkState`/`buffered`) + response captures instead.

Hints ruled out during diagnosis: app SW (scope `/app`, root-scope unregistered on
boot; bug reproduces with curl alone), app event listeners leaking into the LP
(landing ships zero app JS). See [[project-landing-page]] for the routing map.
