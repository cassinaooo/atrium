# design-sync notes — Atrium · Reader

`reader-app` is a **Next.js application**, not a packaged React design-system library
(`package.json` is `private:true`, no `main`/`module`/`exports`). The synced design system is
therefore scoped to what actually exists as a reusable system:

- **Styling** — `src/app/globals.css` (Atrium v2 tokens + ~142 semantic classes). It is a
  Tailwind v4 source file (`@import "tailwindcss"`) but uses **no `@apply`/`@theme`/`@layer`**,
  so the design-system portion is plain CSS. `.design-sync/build-inputs.mjs` strips the
  Tailwind import and prepends the fonts → `.design-sync/atrium.css` (wired via `cfg.cssEntry`).
- **Components** — only `src/components/atrium-icons.tsx` (27 presentational SVG icons,
  imports only React). The app's screen components (`CollectionRow`, `MiniPlayer`,
  `SnippetView`, …) are app-coupled (contexts, DB/apiFetch seams, Next runtime) and were
  deliberately **excluded** — they cannot render standalone in claude.ai/design.

## How the inputs are produced (re-run on every sync — both are idempotent)

1. `node .design-sync/build-inputs.mjs` — regenerates `atrium.css`, `atrium-entry.tsx`, the
   `icon-docs/` group stubs, and merges `componentSrcMap`/`docsMap`/`cssEntry`/`pkg`/
   `globalName` into `config.json` (preserves `projectId`, `shape`, `dtsPropsFor`, `readmeHeader`).
2. `node .design-sync/gen-previews.mjs` — regenerates the 27 authored `previews/<Name>.tsx`.

Then the standard flow: `package-build.mjs` → `package-validate.mjs` → `package-capture.mjs`
(or `resync.mjs` for the driver run). Bundle entry is the custom re-export file, so pass
`--entry ./.design-sync/atrium-entry.tsx`.

## Build facts

- `--node-modules ./node_modules` (repo root; run `npm install` first — react/playwright live there).
- Render check: repo Playwright **1.60.0** pins chromium build **1223**, which matches the VM
  cache (`~/.cache/ms-playwright/chromium-1223`) — no browser install needed.
- Group: icons land under **"Icons"** via the per-icon `docsMap` stubs (`category: Icons`);
  their src dir `components/` is a GENERIC_DIR so the default group would be "general".
- Icons size via a `className` width/height (CSS beats the 20px presentation attr) and colour
  via `currentColor`; previews use small inline `<style>` blocks for this.

## Known render warns (triaged — not new on re-sync)

- `[FONT_REMOTE] "Inter", "Source Serif 4"` — **expected**. The two families load via a Google
  Fonts `@import` in `atrium.css` (the app serves them through `next/font`; no woff2 to ship).
  Not `[FONT_MISSING]`.

## Re-sync risks (what can silently go stale)

- **`atrium.css` tracks `globals.css`.** If `globals.css` adds `@apply`/`@theme`/`@layer`, the
  strip-the-import approach is no longer sufficient — the CSS would need real Tailwind
  compilation. Re-running `build-inputs.mjs` only removes the import line.
- **New / renamed icons** in `atrium-icons.tsx` are picked up automatically by both generators
  (they parse the export list), but a removed icon leaves a stale `previews/<Name>.tsx` +
  `icon-docs/<Name>.md` — delete those by hand (gen-previews/build-inputs only add/overwrite).
- **The icon previews are uniform/generated** from a template in `gen-previews.mjs`; they are
  authored files (no marker) but regenerating overwrites any hand-tweaks — edit the template.
- Fonts are remote (`@import` from fonts.googleapis.com) — they load at runtime, not bundled.
