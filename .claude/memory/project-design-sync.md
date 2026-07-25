---
name: project-design-sync
description: claude.ai/design sync of the Atrium design system (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 47e463b1-93ca-4482-a567-c7dbdbb8046f
---

PR #175 (`feat/design-sync-atrium`) ran the `/design-sync` skill to push reader-app's
**Atrium** design system to a **claude.ai/design** project so Claude's design agent builds
on-brand UI. See [[project-atrium-v2-redesign]] [[project-brand-identity]].

**Project:** "Atrium · Reader", projectId `c3701230-c36c-45ad-a32c-099e373056b7`
(`https://claude.ai/design/p/c3701230-c36c-45ad-a32c-099e373056b7`). Pinned in
`.design-sync/config.json`.

**Key scoping decision:** reader-app is a **Next.js app, NOT a packaged component library**
(`private:true`, no `main`/`module`/`exports`). The design-sync skill expects a built `dist/`
exporting standalone React components. So the synced surface is **deliberately scoped** to what
is actually a reusable system, NOT the app screens (CollectionRow/MiniPlayer/SnippetView are
provider/DB/Next-coupled → can't render standalone, excluded):
- **styles.css** = `src/app/globals.css` tokens + ~142 semantic classes. globals.css is
  Tailwind v4 (`@import "tailwindcss"`) but uses **no `@apply`/`@theme`/`@layer`**, so the DS
  portion is plain CSS — `build-inputs.mjs` just strips the tailwind import + prepends fonts.
- **27 `src/components/atrium-icons.tsx`** as `window.Atrium.*` (only React-pure components).

**Build recipe (package shape, no dist):** custom `--entry ./.design-sync/atrium-entry.tsx`
(re-exports only the icons) + `componentSrcMap` pinning each icon to atrium-icons.tsx (so the
empty `.d.ts` export set + pins = exactly 27 components, no app scanning) + `docsMap` stubs
(`category: Icons`) for grouping + `cssEntry=.design-sync/atrium.css`. Fonts (Inter/Source
Serif 4) are remote `@import` from Google Fonts (`[FONT_REMOTE]`, expected — app uses
next/font, no woff2 to ship). Render check needs no browser install: repo Playwright 1.60.0
pins chromium 1223 = the VM cache.

**Durable inputs (committed under `.design-sync/`):** config.json, conventions.md (the
design-agent README header), NOTES.md, `build-inputs.mjs` + `gen-previews.mjs` (two idempotent
generators deriving atrium.css/entry/icon-docs/previews from source), previews/*.tsx,
icon-docs/*.md. Build artifacts gitignored (`.ds-sync/`, `ds-bundle/`, `.design-sync/.cache`).
`.design-sync/`, `.ds-sync/`, `ds-bundle/` are excluded from tsc + eslint (else the
`"reader-app"`-importing preview fixtures fail the `checks` job).

**Re-sync:** `node .design-sync/build-inputs.mjs && node .design-sync/gen-previews.mjs`, then
`node .ds-sync/resync.mjs --config .design-sync/config.json --node-modules ./node_modules
--entry ./.design-sync/atrium-entry.tsx --out ./ds-bundle --remote <fetched _ds_sync.json>`.
Full skill flow + gotchas in `.design-sync/NOTES.md`. The skill scripts are staged from the
bundled skill into `.ds-sync/` (re-copy on each run). Requires `npm install` first
(react/playwright live in repo node_modules).
