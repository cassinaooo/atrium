# Atrium — visual identity

The app's brand. The Atrium v2 redesign (PR #108) reskinned the UI but left the old
blue **"Reader"** logo, manifest, and favicon in place; this is the matching identity.

![Before / after](./before-after.png)

## The mark — "The Portal"

An atrium is the skylit hall you step into. The mark is an architectural **archway**
— a doorway into the gallery — with a single **bronze shaft of light** falling through
it. It reads as a calm threshold and, subtly, as an "A". Chosen over a serif-"A"
monogram and an aperture-from-above motif because it stays distinctive and legible down
to a 16px favicon and is least likely to be confused with another app.

![Logo directions explored](./logo-directions.png)

## Palette & type (brand surfaces)

| Token | Value | Use |
|---|---|---|
| Warm paper | `#ece5d6` | icon / splash ground, `theme_color` |
| Graphite ink | `#262219` | the arch |
| Bronze | `#8c631c` | the light shaft, accents |
| Wordmark | Inter 600 | "Atrium" |
| Tagline | Source Serif 4 | "A quiet place to read — and be read to." |

> **Palette note:** the live `src/app/globals.css` currently renders `--paper:#fdfaf7`
> and `--accent:#a75e0c` — a pre-existing drift from the documented Atrium v2 brand
> (`#ece5d6` / `#8c631c`). These brand surfaces use the **documented** values. In-app
> surfaces (login wordmark, thumbnail glyphs) use the CSS vars, so they track whatever
> `globals.css` defines. Reconciling `globals.css` to the brand values is a one-line
> change left out of this PR (it repaints the whole app).

## Assets

Hand-authored SVG sources:
- `public/atrium-mark.svg` — the mark alone (transparent ground)
- `public/atrium-logo.svg` — horizontal lockup (mark + wordmark)
- `src/app/icon.svg` — favicon tile (auto-served by Next at `/icon.svg`)

Rasterised outputs (regenerate with `node scripts/identity/gen-assets.mjs`):
- `public/icons/icon-{192,512}.png` — PWA "any" icons (rounded tile)
- `public/icons/maskable-{192,512}.png` — PWA maskable (full-bleed, 80% safe zone)
- `src/app/apple-icon.png` — Apple touch icon (180px)
- `src/app/favicon.ico` — 16/32/48 multi-size ICO
- `src/app/opengraph-image.png` / `twitter-image.png` — 1200×630 social card

![Asset contact sheet](./asset-contact-sheet.png)

The dashed circle on the maskable icons marks the 80% safe zone — the mark must stay
inside it so Android's adaptive-icon crop never clips it.

## Where it's wired

`public/manifest.json` (name / colors / icons), `src/app/layout.tsx` (title, theme,
OpenGraph/Twitter), `src/app/login/page.tsx` (mark + wordmark), `public/sw.js` (push
icon), `src/lib/media-session.ts` (lock-screen artwork). Guarded by
`tests/unit/identity-assets.test.ts`.

![Login screen](./login.png)
