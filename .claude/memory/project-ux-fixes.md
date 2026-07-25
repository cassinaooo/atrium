---
name: project-ux-fixes
description: UX-fixes follow-up to the sweep (PRs
metadata: 
  node_type: memory
  type: project
  originSessionId: 96d1d1b1-c0b2-4869-9cc9-5e82518e5fa4
---

Three fixes after the [[project-ux-sweep]] validation, shipped as **three
independent PRs off `main`** (#75 avatar, #76 Shared parity, #77 edge padding).

**1. Tab shell MUST live in a shared layout, not in each page (#75).** The four
tabs (`/`, `/snippets`, `/archive`, `/shared`) used to each render their own
`<AppHeader/>` + their own `loading.tsx` `HeaderSkeleton`, so every tab switch
**remounted the shell** — the user avatar flashed (skeleton → fresh `<img>`) and
re-fetched. Fix: a **`app/(tabs)/route-group` layout** renders `AppHeader` +
`MainNav` + the auth guard once; the App Router keeps it mounted across
navigation between its children, so the top bar never remounts. A single
`(tabs)/loading.tsx` fills only the content area. **Snippet detail/editor routes
stay OUTSIDE the group** (`app/snippets/[id]`, `app/snippets/new`) so they keep
their own `<AppHeader back/>` with no tab bar — verified Next 16.2.6 is fine with
the `snippets` segment existing both in `(tabs)` (list) and outside (detail);
they're different URL paths so no collision. **Any new top-level tab goes in
`(tabs)/`.** Regression guard: `avatar-stable.spec.ts` navigates tabs via
client-side links and asserts the original avatar node stays `isConnected` (no
remount) + is fetched exactly once. Confirmed it FAILS on `main` (`isConnected:
false`).

**2. Visual updates apply to ALL list views — including Shared (#76).** The
sweep skipped `SharedCard`; it was rebuilt to the shared card chrome
(`CardThumbnail` — app glyph, shares carry no favicon snapshot — `CARD_RADIUS`,
uniform truncating title + footer, subtle shadow; word/listen stats for snippet
shares, hostname for link shares; `Shared by {firstName}` attribution). **Type
badges are now FULLY removed** — `LinkTypeBadge`/`SnippetTypeBadge` were deleted
(SharedCard was their last consumer; the old "still used by SharedCard/SnippetView"
note in [[project-ux-sweep]] is obsolete). **Shared accept/reject moved off swipe
and into the shared `CardActionsMenu`** (the whole Shared swipe model in
[[project-sharing]] is now historical). `CardActionsMenu` was generalized: it
takes an optional `actions: CardAction[]` list (Shared uses "Move to
Snippets/Links" = accept, "Remove" = reject) while keeping its default
Share/Archive/Delete trio — **it is the single menu component for every card.**

**3. iOS safe-area edge padding needs `viewportFit: "cover"` (#77).** Rounded
display corners clipped edge-anchored controls (snippet Play button, MiniPlayer
play/pause at the bottom-left corner). The root cause was that
**`viewportFit` was never set**, so `env(safe-area-inset-*)` resolved to **0** on
iOS and even the MiniPlayer's existing `safe-area-inset-bottom` did nothing. Fix:
add `viewportFit: "cover"` to the `viewport` export in `layout.tsx`, then pad
edge controls with `max(1rem, env(safe-area-inset-left|right))` (1rem floor +
inset). No effect on the Fold 6 target (insets are 0 there). Guard:
`edge-padding.spec.ts` asserts the viewport meta contains `viewport-fit=cover`
and that the buttons keep a min gap from the screen edges at iPhone width.

**Testing gotcha — dev-mode cold-compile flakiness.** CI runs Playwright against
`next dev`, which compiles each route's **client** bundle on its first
client-side navigation (several seconds, even after the document is warmed by a
`goto`). Tab-nav tests that click `tab-*` links flake on the first hit with a
generic `toHaveURL` timeout. Use generous timeouts (`test.setTimeout(180_000)`,
per-nav 30s) so the test self-warms; CI's `retries: 2` also covers it. Seen on
`avatar-stable` (mine) and the pre-existing `player-queue` "persist across tabs"
test. Relates to [[project-ux-sweep]], [[project-sharing]], [[feedback-shared-supabase]].
