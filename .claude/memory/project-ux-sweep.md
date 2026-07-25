---
name: project-ux-sweep
description: "UX refresh sweep (cards, snippet screen, player, sharing, loading, nav) — the 5-PR stack, conventions, and decisions. Started on feature/ux-sweep."
metadata: 
  node_type: memory
  type: project
  originSessionId: 96d1d1b1-c0b2-4869-9cc9-5e82518e5fa4
---

A multi-PR **UX refresh sweep** (branch `feature/ux-sweep`, stacked PRs off
`main`). Five PRs, in order: **1** cards visual + radius foundation (#60), **2**
card interactions (3-dots menu, reorder-only hold, no drag ghost) (#61), **3**
top bar + loading/reactivity (#62), **4** snippet screen + player (#65), **5**
sharing UX (#67).

**Sharing UX (PR5, #67).** The share sheet's email step shows a **Recent** row
(`getRecentRecipients` in shares-db → `GET /api/shares/recipients`): the sender's
distinct recent recipients, newest-first, name+avatar looked up by email (two
plain queries, NOT a PostgREST FK embed). Tapping a recent recipient **shares
directly, skipping confirm** (they're known). A typed email still confirms — and
confirm/done now show the recipient **avatar** (`lookupRecipient` returns
`avatarUrl`; photo or initial fallback via `avatarInitial`). New `Avatar` helper
is inline in `ShareSheet`.

**Nested border-radius is now a project-wide rule** (`src/lib/nested-radius.ts`,
unit-tested). Anchor `CARD_RADIUS = 4` at the card; any element nested `P` px
inside uses `innerRadius(outer, P) = max(0, outer − P)` so arcs stay concentric.
With a 4px card and ≥4px padding the inner corner collapses to square (0) — that
is intended, not a bug. Use the util for any new nested radii; don't hardcode.

**Card thumbnail = the site logo, captured at save time** (user decision, PR1).
Links store `items.favicon_url` (migration `20260607000000_item_favicon.sql`);
`fetch-meta.ts` extracts the declared `<link rel=icon>` else falls back to
`/favicon.ico`. `CardThumbnail` renders it in a square box and **falls back to
`/app-glyph.svg`** on any load error; snippets (no source site) always show the
glyph. `favicon_url` is **optional** on `createItem` input so the share-accept
path keeps compiling. **`cover_url` (the page thumbnail) was deliberately KEPT**
in the data layer — it's no longer shown on the card but reserved for a future
offline-reading header. Do not remove it.

**Type badges (`LinkTypeBadge`/`SnippetTypeBadge`) dropped from list cards**
(type is inferrable: links show their URL, snippets show word count + listen
time). **[UPDATE per [[project-ux-fixes]] / PR #76: the badge components were
DELETED — SharedCard was rebuilt to the shared chrome and was their last
consumer. Don't reintroduce type badges on any list card.]** The archive test now
asserts type via the stats footer ("min listen"), not the badge.

**Card interaction model (PR2, shipped).** Hold = **reorder only**; the old
swipe (archive/delete) and long-press-to-share were removed from Links/Snippets
cards and `use-long-press.ts` was **deleted**. Card actions live in
`CardActionsMenu` (the ⋯ button → Share / Archive / Delete; "Restore" in the
Archive tab). Tap still opens the card — a pointer-move guard in each card
suppresses the trailing click after a dnd-kit reorder drag. The **drag ghost is
gone**: both lists removed `DragOverlay` and the dragged-item fade; the held card
follows the pointer at full opacity (its useSortable transform) and the list
reflows. The Shared tab still uses swipe (accept/reject) — unchanged.

**CI / stacked-PR gotcha.** `.github/workflows/ci.yml` triggers `pull_request`
only for `branches: [main]`, so a PR whose base is a feature branch gets **no
CI**. For this stack, **open each PR with base `main`** (the branch carries the
predecessors' commits until they merge; GitHub auto-narrows the diff). Changing
an existing PR's base does NOT fire CI (base-edit isn't a default `pull_request`
type) — **close+reopen** the PR to trigger a run.

**Top bar + loading (PR3, shipped).** The **"Reader" word-mark was dropped** from
`AppHeader` (the tabs orient the user; the document/PWA title in `layout.tsx`
stays "Reader" — that's not the top bar). Detail screens pass `<AppHeader back />`
→ a `BackButton` (`router.back()`, falls to `/snippets`). **Instant nav** is
route-level `loading.tsx` (NOT a client refactor): the four tab routes render
`HeaderSkeleton + MainNav + ListSkeleton`, and `/snippets/[id]/loading.tsx`
renders a back-header + paragraph skeletons so opening a snippet doesn't block on
the server. Shared `src/components/skeletons.tsx` (`CardSkeleton`/`ListSkeleton`
`data-testid="list-skeleton"`, `SnippetViewSkeleton`, `HeaderSkeleton`) matches
the 4px card geometry and is reused by all four list components' in-flight state.
The old per-component pulse markup was replaced. Swipe-to-archive/delete was
**removed from Links & Snippets** (PR2); the **Shared tab swipe (accept/reject)
is untouched** (see [[project-sharing]]).

**Snippet screen + player (PR4, shipped #65).** Viewer shows ONLY the rendered
snippet — the Markdown/Raw-HTML **view tabs were removed** (they live in the
editor); Play+Edit are **icon-only**, right-aligned on the title row; the badge
is gone; the screen **auto-scrolls** to the playing paragraph (effect on
`activeSegment` → `scrollIntoView`). **MiniPlayer** is play/pause + seek ONLY
(prev/next + per-paragraph title removed; play button ~30% smaller). Status =
`{title} - {cur}/{total}` via pure `currentPosition` + `formatPlayerStatus`
(`src/lib/player-status.ts`, unit-tested); the title CSS-truncates with the
counter as a non-shrinking suffix (ellipsis before the dash). `segmentTracks`
now takes the **snippet title** (3rd→2nd arg) so paragraph tracks carry it (was
"Paragraph N"); `next`/`prev` stay in the PlayerProvider for auto-advance +
lock-screen. **"Listen to all" removed** from the list — paragraph playback is
the only queue now; tests that needed a multi-clip queue build it from a
**2-paragraph snippet** instead. `testid` renames: `mini-title`→`mini-status`.

**Excerpts removed from ALL card views (#60 review).** The filling thumbnail made
its size vary with the excerpt's 1-vs-2 lines, so the excerpt/preview line was
dropped from `ItemCard`, `SnippetCard`, AND `SharedCard` — every card row is now
a uniform height. The excerpt is still SAVED (fetch-meta), just not shown. Cards
are title + footer only.

**CI won't run on a PR that conflicts with `main`.** A `pull_request` workflow
runs against the `refs/pull/N/merge` ref; if the PR is `mergeable: CONFLICTING`
(GitHub can't compute that ref) **no run is ever created** — it looks like CI is
"not firing" with zero queued runs. Diagnose with
`gh pr view N --json mergeable,mergeStateStatus`; fix by merging `origin/main`
into the branch and resolving. (Here the other worker merged a telemetry refactor
that touched `ShareSheet`, conflicting with PR5's rewrite.) The earlier
close/reopen dance only helps when the event was genuinely dropped, NOT when the
merge ref is uncomputable. Project now wraps API calls in `apiFetch`
(`@/lib/api-fetch`, full failure diagnostics) — use it, not bare `fetch`.

**Review-feedback gotchas (PRs #60/#61 iteration):**
- **Square thumbnail filling a flex row** (`CardThumbnail`): a stretched flex
  height isn't "definite", so `aspect-square`/`h-full` collapse the width.
  Measure the stretched height with a **ResizeObserver and mirror it onto the
  width**; image absolutely centered so it never drives box size. (CI-stable.)
- **dnd-kit touch reorder needs MOUSE+Touch sensors, not Pointer+Touch.** Three
  things all had to be right for hold-to-reorder to work on a phone: (1)
  `touch-action: manipulation` (not `pan-y`, which makes a reorder only start
  after a sideways nudge); (2) `user-select: none` + `-webkit-touch-callout:
  none` on the sortable wrapper, else the iOS long-press selects text / opens the
  callout and eats the drag; (3) use **`MouseSensor` + `TouchSensor`**, NOT
  `PointerSensor` + `TouchSensor` — a finger fires pointer events, so
  PointerSensor (10px, no delay) races the TouchSensor (500ms hold) and the
  browser scroll and cancels the drag. Touch behavior is NOT reproducible by a
  normal Playwright drag, BUT a CDP `Input.dispatchTouchEvent` hold-drag DOES
  exercise the real TouchSensor path in headless chromium (see
  `touch-reorder.spec.ts`): touchStart → wait >500ms still → touchMove steps →
  touchEnd reorders the card.
- **"No ghost" + held-card keeps real size**: re-add `DragOverlay` (renders the
  dragged card at captured size following the pointer) AND hide the source row
  `opacity: 0` (not 0.4). Overlay = the held card; source hidden = no ghost; list
  reflows = the drop gap.
- **⋯ menu** is an **absolute top-right overlay** (not a flex column) so content
  keeps full width; title reserves `pr-6`. The overlay must NOT have its own
  `z-index` (e.g. `z-10`): that makes it a stacking context per card, trapping the
  open dropdown's `z-50` inside one card so the NEXT card (later DOM, same z)
  paints its ⋯ over the menu. Leave the overlay z-auto so the popover's z-50
  escapes to the page level. Guard: `card-actions.spec` does `elementFromPoint`
  at the next card's ⋯ and asserts it resolves into the open menu.

**Test isolation on a shared VM** (when another worker contends for port 3000 /
the next-server lock): run your own dev server on a unique port and run Playwright
with **`BASE_URL=http://localhost:<port>`** — `playwright.config.ts` skips its own
`webServer` when `BASE_URL` is set, so you never fight for 3000. Use
`fuser -k <port>/tcp` (only your port) instead of `pkill -f next` (kills others).
Branch-switching under a running `next dev` serves stale bundles → `rm -rf .next`
+ restart when you change branches. For the DB, also isolate via `/start-supabase`
(repaired #64 + lean stack #69 — works now) rather than sharing :54321; see
[[feedback-shared-supabase]].

Relates to [[project-snippets]], [[project-sharing]], [[project-swipe-actions]],
[[project-drag-reorder]], [[audio-player]], [[project_form_factor_fold6]].
