# Atrium — visual identity

The app's brand: the logo mark, PWA icons, favicon, and social card. All of it is
generated from a single hand-authored mark so the tab favicon, home-screen icon, and
OG card always agree.

## The mark

A **squared letter "A"** — the Atrium rounded-square frame with its lower half removed
and the legs tapered inward — crossed by a **bronze crossbar** gently bent (≈160°) like
an open book, overshooting each leg by one stroke width. Graphite frame, bronze
crossbar; the "A" for Atrium, the open book for reading.

## Palette & type (brand surfaces)

| Token | Value | Use |
|---|---|---|
| Warm paper | `#fdfaf7` (`--paper`) | icon / splash ground, `theme_color` |
| Graphite ink | `#262219` (`--ink`) | the letterform |
| Bronze | `#a75e0c` (`--accent`) | the crossbar, accents |
| Wordmark | Inter 600 | "Atrium" |
| Tagline | Source Serif 4 | "A quiet place to read — and be read to." |

> **`globals.css` is the single source of truth for colour.** These brand surfaces use
> the exact `--paper` / `--ink` / `--accent` token values; in-app surfaces (login
> wordmark, thumbnail glyphs) reference the CSS vars directly. If a token changes in
> `globals.css`, re-run `node scripts/identity/gen-assets.mjs` to re-sync the rasters.

## Assets

Hand-authored SVG sources:
- `public/atrium-mark.svg` — the mark alone (transparent ground)
- `public/atrium-logo.svg` — horizontal lockup (mark + wordmark)
- `src/app/icon.svg` — favicon tile (auto-served by Next at `/icon.svg`)

Rasterised outputs (regenerate with `node scripts/identity/gen-assets.mjs`):
- `public/icons/icon-{192,512}.png` — PWA "any" icons (rounded tile, mark at scale 0.72)
- `public/icons/maskable-{192,512}.png` — PWA maskable (full-bleed, mark 0.72, well inside 80% safe zone)
- `src/app/apple-icon.png` — Apple touch icon (180px)
- `src/app/favicon.ico` — 16/32/48 multi-size ICO
- `src/app/opengraph-image.png` / `twitter-image.png` — 1200×630 social card

![Asset contact sheet](./asset-contact-sheet.png)

All tiles set the mark to **scale 0.72** for comfortable breathing room — enough that
the A's legs clear every launcher mask (circle / rounded-square / squircle) and stay well
inside the maskable 80% safe zone. The mark itself is **optically centered**: it's nudged
up `translate(0 -4.79)` in its 100-unit box so its *visual mass center* (not its bounding
box) lands at the tile center — it's bottom-heavy, so bbox-centering read as sitting low.
See [`optical-centering/`](./optical-centering/README.md).

## Where it's wired

`public/manifest.json` (name / colors / icons), `src/app/layout.tsx` (title, theme,
OpenGraph/Twitter), `src/app/login/page.tsx` (mark + wordmark), `public/sw.js` (push
icon), `src/lib/media-session.ts` (lock-screen artwork). Guarded by
`tests/unit/identity-assets.test.ts`.

![Login screen](./login.png)
