---
name: project-links-feature-flag
description: Save-links gated behind an on-device Settings toggle (default OFF) — the FEATURES section + how the home box is hidden
metadata: 
  node_type: memory
  type: project
  originSessionId: 6e1ab8f6-3c94-4476-abc9-8f39f13deeeb
---

PR #182 (`feature/gate-save-links`): the "save a link" feature isn't ready, so
it's behind an **on-device** toggle. Default **OFF** ⇒ the "Paste a link…" box
(`AddItemBar`, top of home) is hidden; the collection list + compose FAB are
untouched. Link-saving is cleanly isolated from the paste-text / "write a
passage" flow (the `+` FAB → `/snippets/new`), so gating the box touches nothing
else.

- **`src/lib/links-flag.ts`** — `getLinksEnabled()/setLinksEnabled()` over guarded
  `localStorage` key `links.enabled` (mirrors `notification-storage.ts`). Value is
  the string `"true"`/`"false"`; absent/garbage ⇒ OFF. `setLinksEnabled` also
  dispatches `LINKS_FLAG_CHANGED_EVENT` on `window` so a mounted consumer reacts
  live.
- **Settings FEATURES section** (`FeatureSettings.tsx`, added to
  `(tabs)/settings/page.tsx` after Notifications): one "Links" toggle row (title +
  description "Enables saving links from the home screen" + `<Toggle>`), matching
  the Notifications row layout. **No Save button** — no OS prompt to defer, so it
  persists immediately on toggle (owner: no confirmation dialog).
- **`AddItemBar` gate**: `useState(false)` initial (matches SSR + OFF default → no
  hydration flash), reads the flag in a mount effect, `return null` when off;
  listens to `LINKS_FLAG_CHANGED_EVENT` + `storage`. Enabled users get a brief
  post-mount reveal — screenshots of the ON state must
  `waitFor` the box, not shoot at `networkidle`.
- Tests: `tests/unit/links-flag.test.ts` (fake-localStorage) +
  `tests/integration/ui/links-flag.spec.ts`.
- **GOTCHA — default-OFF broke specs implicitly relying on the home link box.**
  Three specs used `getByPlaceholder(/Paste a link/)` as a "home loaded" signal or
  baked AddItemBar into home layout; gating it OFF broke them. Fixes:
  `notification-prompt.spec.ts` + `install-prompt.spec.ts` → use always-present
  `new-snippet-fab` as the load signal; `drag-reorder.spec.ts`'s `item-card-idle`
  pixel snapshot shifted ~1px (card moved up) → that ONE test sets
  `localStorage.links.enabled="true"` + waits for the bar so the card sits at its
  baseline. When adding a home-gating flag, grep specs for the gated element first.
- **Validation caveat:** item-card / items specs 500 under `next dev` (the known
  `pg.ts` `toISOString` bug — [[project-direct-pg]]-adjacent), so drag-reorder only
  runs green on a PROD build. Local prod-build validation: `npm run build` then
  `npm run start -- --port <mine>` + `BASE_URL=…` (see
  [[feedback-dont-kill-others-processes]] — use my own private port, not :3000).
