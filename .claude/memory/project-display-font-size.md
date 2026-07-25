---
name: project-display-font-size
description: "Settings → Display → Text size — on-device S/M/L/XL passage font size; reader-prose CSS-var mechanism, M=16 new default"
metadata: 
  node_type: memory
  type: project
  originSessionId: 47fb58c4-cab3-48a2-9150-21e33ab1b4da
---

PR #212 (`feature/display-font-size`): a **Settings → Display** section with a
segmented **S/M/L/XL** control that scales the **passage reading content**.
Client-only (localStorage), no server sync — same idiom as the Features "Links"
flag ([[project-links-feature-flag]]): no Save button, persists on tap.

- **`src/lib/reader-font.ts`** — guarded localStorage seam (`getReaderFontSize`/
  `setReaderFontSize`/`applyReaderFontSize`), SSR/blocked-store safe. Steps
  `READER_FONT_SIZES` = S14 / **M16 (default)** / L18 / XL20. **L(18) reproduces
  the reading size the app had before this control**; the new default steps DOWN
  to M(16). Applies the size as the `--reader-font-size` CSS var on
  `document.documentElement`.
- **Mechanism:** the reading prose consumes the var via `.prose.reader-prose {
  font-size: var(--reader-font-size, 16px) }` in globals.css. The two-class
  selector beats base `.prose` (18px) regardless of source order; var fallback =
  default step ⇒ SSR/pre-hydration paints flash-free. `SnippetView.tsx`
  `proseClass = "prose reader-prose"` covers BOTH reading branches (instant
  overlay + cold route). Editor preview keeps plain `.prose` (unscaled, by design).
  Everything in `.prose` is `em`-relative, so headings/quotes scale with the base;
  passage **title/chrome stay fixed**.
- **`ReaderFontApplier`** (root layout) applies stored size on boot + on change
  (same tab: `reader-font:changed` event; other tabs: `storage`).
- **`DisplaySettings`** = segmented `radiogroup`; CSS `.seg`/`.seg-btn` (accent-fill
  active) added near `.toggle`. Section inserted after Notifications, before Features.
- Tests: `tests/unit/reader-font.test.ts` + `tests/integration/ui/display-font-size.spec.ts`
  (asserts computed px 14/18/20 on `snippet-rendered`, default M, persists across
  reload incl. cold-route deep-link). Reading-view e2e needs a **prod build** (dev
  500s — the pg.ts toISOString bug, see [[project-instant-passage-overlay]]).
- **REGRESSION the default-size change caused:** dropping the default 18→16px
  shortened the reading document, which broke `continue-playback.spec.ts:260` — it
  asserts a fixed **120px** follow-scroll delta on the LAST paragraph, where the
  follow-scroll clamps at max document scroll, so a shorter doc can't pull seg-3 up
  as far (~77px). Fix: pin that geometry test to Large (18px) via
  `addInitScript(localStorage 'reader.font-size'='large')`. LESSON: any reading-view
  test asserting a scroll DELTA / absolute px is now font-size-dependent — pin the
  size it was calibrated against. Only that one spec in the suite was affected.
- **GOTCHA (cost me a full test run):** a stale `npm run start` from a PRE-change
  build kept holding my port (`kill` raced / EADDRINUSE on restart), so the UI spec
  silently ran against the OLD bundle and all 5 "failed". ALWAYS `curl …/settings |
  grep <new-testid>` to confirm the served build actually contains your change
  before trusting a UI pass/fail. (Port hygiene: [[feedback-random-ports]] /
  [[feedback-dont-kill-others-processes]].)
