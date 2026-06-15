# Atrium v2 — implementation handoff spec

The **source of truth** is this branch (`proto/atrium-v2`): `src/app/globals.css`
(design system), `src/app/_components/*` (components), `src/app/**/page.tsx`
(screens), and `src/proto/mock/*` (faithful mock backend). This doc summarises the
final decisions so the production implementation can reproduce them without
reverse-engineering the CSS. Screenshots: `docs/shots/atrium-v2/`. Rationale:
[CHANGES.md](./CHANGES.md) · [IMPLEMENTATION.md](../atrium/IMPLEMENTATION.md) ·
[DISCOVERY.md](../DISCOVERY.md).

> Form factor: design at **344px (Fold-6 cover) first**, verify iPhone ~390 and
> Fold-open 884. Single column always; all nav at the bottom for thumb reach.

## Naming / vocabulary (final)

| Concept | Label |
|---|---|
| The merged saved-items list (home) | **Collection** |
| Received shares | **Inbox** |
| Archived items | **Archive** |
| Settings | **Settings** |
| A saved link | shown as **Article** |
| A saved text (was "snippet") | **Passage** |

**These are display labels only — there is NO functional rename.** The production
code/DB/API keep their current names: a "Passage" is the existing *snippet*
(`snippets` table, `/api/snippets`, `Snippet*` components), an "Article" is the
existing *link/item*, "Collection" is the merged home over both, and "Inbox" is
the existing *shared-with-me* (`shares`, `/shared`). Apply the vocabulary at the
**view layer**; do not rename tables, routes, types, or components. **No TTL on
shares/Inbox** — earlier "expires in 30 days" copy was removed (it was a misread
of a GCS-signed-URL note, tracked separately).

## Design tokens (from `:root` in globals.css)

```
--paper:#ece5d6   --surface:#f6f1e5   --surface-2:#efe8d8
--ink:#262219     --ink-soft:#58503f  --muted:#8b8170
--accent:#8c631c  --accent-soft:#a3742a            (single highlight/accent)
--danger:#9c4327
--rule:#c8bda3    --rule-soft:#c8bda3              (ONE divider colour everywhere)
--lamp:rgba(140,99,28,0.20)                         (TTS highlight wash)
--radius:2px                                        (near-square)
```
- **Accent `#8c631c`** = play-ring outline, primary-button fill, seeker pointer,
  selected nav icon, avatar initial, links, FAB, type-tag.
- **Amber is NOT used as a separate token anymore** — the accent is the one warm.
- Background has a faint top-down light gradient (`#f0e9da → --paper`).

## Typography

- **Inter** (`--font-display`) — UI, headings, card titles.
- **Source Serif 4** (`--font-body`) — reading body (`.prose`) + reading-view title.
- Card title 14px/600; reading title 23px/600; prose 18px/1.8; nav labels 9.5px
  uppercase; meta 11px.

## Components & behaviours

**Top bar (`.masthead`) — same on every screen (Collection, Passage, Settings…):**
fully **opaque** bar (text vertically centred on solid paper), with the **opacity
gradient *below* the bar** (`::after`, height **9px**, paper→transparent) and **no
divider**. `position: sticky; top:0`, padding `11px 20px` + `env(safe-area-inset-top)`
so it stays tight when browser chrome collapses.

**Bottom nav (`.tabbar`):** 4 tabs, `repeat(4,1fr)`, translucent + blur, 1px top
rule. ~20% shorter than a stock tab bar (padding 6px, icon 19px, label 9.5px).
Active tab = accent. Icons (consistent front-view line set, 1.5 stroke):
- Collection = **Bookmark** · Inbox = tray · Archive = **front-view box**
  (`ArchiveDown` — the *same* glyph used by the card/passage context menu) ·
  Settings = **sliders**.

**Collection list:** borderless rows separated by a single hairline (`--rule`),
tight padding (`11px 2px`). Each row: thumbnail (48px) **or** a glyph tile
(`▢` article / `¶` passage); title (2-line clamp); meta = `ARTICLE|PASSAGE · N min`;
a **vertical action stack** on the right (play-ring over `⋯`). Tapping the row →
reading view; play-ring → reading view autoplaying. A bronze compose **FAB**
(bottom-right) writes a new passage. Add-link bar pinned under the header.

**Reading view:** opaque top bar; reading title (Source Serif); meta (host · listen
time); **Listen** (accent primary) + **Refine** (ghost). The piece is cued in the
player on arrival.
- **Spoken-sentence highlight:** soft accent wash (`--lamp`, no underline). Dimming
  is **scoped to the current paragraph only** (`.para-active .s {opacity:.5}`); the
  rest of the document stays full strength. Continuous follow-scroll keeps the
  active line ~30% down. Honour `prefers-reduced-motion`.
- **Refine:** inline, streams token-by-token (~1.2s TTFA), auto-applies + persists,
  reversible (Revert).

**Player (`.mini`) — docked:** `position: fixed; left/right:0; bottom:0`, full-width
(max 520 centred), **no border-radius**, uniform 14px padding (+ safe-area bottom).
Shown **only on the reading screen** (never on Collection — so it can't cover the
FAB). Row: round accent play/pause + title/sub (`Passage k of n · reading aloud`) +
prev/next. **Waveform seek bar** (2px bars, 6px gaps, 13px tall): unplayed bars =
faded ink `rgba(38,34,25,.22)`, **played bars = solid `--ink` (black)**, **seeker
pointer = `--accent` (bronze), 3px**. Mono-ish timecodes left/right.

**Inbox cards:** title + thumb + preview play on top; **sender + duration at the
bottom** with actions: **Dismiss = icon-only ✕** (ghost), **"To collection" =
accent** primary. No expiry text.

**Share sheet:** recent recipients (one-tap) + email; success → "It's waiting in
their inbox." No TTL copy.

**Settings:** page title left (`.rule-flourish`); **section labels right-aligned**
(Profile / Notifications / About) to separate them from the title. Notification
section keeps the effective-state status line (On/Off/Blocked) + Save-gated OS prompt.

**Buttons:** `.btn` never wraps its label. Primary = accent fill; ghost = 1px rule.
**Confirm dialog** gates delete; archive is one optimistic tap; all mutations are
optimistic with the card animating out.

## Mock → real mapping (what to wire in production)

| Mock module | Replace with |
|---|---|
| `proto/mock/store.tsx` (optimistic store + latency) | real data layer / server actions over the items + passages + shares APIs; keep the optimistic + animate-out behaviour |
| `proto/mock/player.tsx` (simulated audio clock) | the real `PlayerProvider` / `AudioEngine` (gapless MSE) — the highlight/scrub contract is identical (index + time → active sentence) |
| `proto/mock/markdown.ts` (render + `wrapSentences`) | the real render-markdown + `wrap-sentences` (browser DOMParser); keep the `.s[data-p][data-s]` + `.para-active`/`.is-active` class contract |
| `proto/mock/refine.ts` (streaming stand-in) | the real streaming `/api/.../refine` route |
| `proto/mock/seed.ts` / `content.ts` | real fetched data; `readingMarkdown()` is where extracted article text lands for link items |

Data shapes in `proto/mock/types.ts` mirror the real `LibraryItem`/share/payload
types, so binding is mechanical.

## Known quirks / to verify in production

- The mock estimates the active sentence from elapsed time (no word timestamps) and
  can occasionally span two short sentences on a long paragraph — the real app has
  the same estimation; not a regression introduced here.
- Mobile dynamic-toolbar: the player is docked at `bottom:0` specifically so it
  can't be clipped on scroll — verify on a real device.
- This prototype removed `src/app/api` + instrumentation to keep the preview build
  lean; stale `tests/integration/api/*` reference those and are not part of the
  consumable design.
