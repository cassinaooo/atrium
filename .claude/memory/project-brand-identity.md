---
name: project-brand-identity
description: Atrium logo + PWA shell/favicon/OG identity (PR #156) — "The Portal" mark, asset locations, regen script, palette-drift gotcha
metadata:
  type: project
---

The app's visual **identity** (logo, PWA icons, favicon, OG card) — shipped in PR #156
on `feature/atrium-identity`. Atrium v2 (PR #108) reskinned the UI but left the old blue
**"Reader"** identity (blue circle "R" `/api/icon` route, blue open-book `app-glyph.svg`,
`manifest.name:"Reader"`). #156 replaces all of it. See [[project-atrium-v2-redesign]] [[project-pwa-state]].

**The mark — "The Light Well":** the atrium **oculus seen from above** — a graphite
**frame** around a **bronze core** of light (concentric squares). Owner picked it from 3
rendered + Gemini-reviewed directions (runners-up: "The Portal" archway, "The Beam" serif-A
+ bronze crossbar — owner first picked Portal, then switched to C after seeing it built).
Geometry (100×100 viewBox): outer `rect x20 y20 w60 h60 rx11 fill=none stroke=#262219
stroke-width=9`, inner `rect x40 y40 w20 h20 rx4.5 fill=#8c631c`. NOTE the square corners
sit just outside the 80% maskable safe circle at scale 1 — the generator scales the mark to
**0.82** for maskable so corners land inside; "any"/favicon use scale 1.

**Asset locations:**
- Hand-authored SVG sources: `public/atrium-mark.svg` (transparent mark), `public/atrium-logo.svg`
  (mark+wordmark lockup, Inter), `src/app/icon.svg` (favicon tile, paper ground).
- Rasterised (committed) outputs — regen with **`node scripts/identity/gen-assets.mjs`**
  (Playwright rasterises the same mark; needs chromium): `public/icons/icon-{192,512}.png`
  (PWA "any", rounded tile), `public/icons/maskable-{192,512}.png` (full-bleed, mark scaled
  0.82 to stay in the 80% safe zone), `src/app/apple-icon.png` (180), `src/app/favicon.ico`
  (16/32/48 multi-size, PNG-in-ICO via a hand-rolled packer), `src/app/opengraph-image.png`
  + `twitter-image.png` (1200×630, from `scripts/identity/og-template.html`).
- Next App-Router file conventions auto-wire `<head>`: `src/app/{icon.svg,apple-icon.png,
  opengraph-image.png,twitter-image.png}` → no manual `<link>`/meta needed. `layout.tsx`
  sets title/appleWebApp/openGraph/twitter + **`metadataBase`** (from VERCEL_* envs, localhost
  fallback) so OG URLs are absolute.
- Wiring also in: `public/manifest.json` (name/colors/icons + static, NOT `/api/icon` —
  that route is **deleted**), `src/app/login/page.tsx` (mark + "Atrium" wordmark),
  `public/sw.js` (push icon → `/icons/icon-192.png`), `src/lib/media-session.ts`
  (lock-screen artwork → `/icons/icon-512.png`, artist "Atrium").
- Docs + screenshots: `docs/identity/`. Guard test: `tests/unit/identity-assets.test.ts`
  (fast `checks` job — manifest name/colors/icons-exist, brand files present, no old blue).

**Palette — `globals.css` is the SOURCE OF TRUTH for colour (owner ruling).** The brief/v2
memory cited `#ece5d6`/`#8c631c`, but the assets ship the LIVE tokens: `--paper #fdfaf7`,
`--ink #262219`, `--accent #a75e0c` (the bronze hardcoded into the SVG/PNG sources +
manifest theme/bg + layout themeColor are these exact values). If a token changes in
globals.css, re-run `gen-assets.mjs` to re-sync the rasters. Don't reintroduce `#ece5d6`/
`#8c631c` — that was the rejected brief value.

**Note:** default thumbnail glyphs (`▢` Article / `¶` Passage, `.thumb-glyph` in
CollectionRow/SharedCard) were reviewed and **kept** — already on-brand; left untouched to
avoid collisions with parallel UI work.
