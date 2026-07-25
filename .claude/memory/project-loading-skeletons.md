---
name: project-loading-skeletons
description: Loading skeletons use a custom skeleton-pulse animation (not Tailwind's stock animate-pulse); strength/feel is tuned in globals.css + skeletons.tsx, guarded by a unit test.
metadata:
  node_type: memory
  type: project
---

The list/loading skeletons (`src/components/skeletons.tsx` — `CardSkeleton`,
`HeaderSkeleton`, `SnippetViewSkeleton` — plus the snippet route
`src/app/snippets/[id]/loading.tsx`) no longer use Tailwind's stock
`animate-pulse`. PR #91 replaced it because that pulse (opacity 1→0.5 over 2s)
on near-white `gray-100/200` fills was imperceptible — it read as "nothing is
happening" (Gemini called the live capture "ghost-like").

**Where the strength/feel lives now:** a custom `@keyframes skeleton-pulse` +
`.skeleton` utility in `src/app/globals.css` (deeper trough `opacity: 0.35` → a
0.65 swing, +30% vs the stock 0.5; faster `1.4s` cadence), paired with darker
fills in the components (`gray-200` for cards/lines, `gray-300` for
avatars/titles). To tune the loading feel, edit those two spots together — a
bigger opacity swing on a too-light fill is still invisible, so amplitude and
fill-contrast move together.

**Guards:** `tests/unit/skeleton-pulse.test.ts` pins swing ≥0.65 / cadence <2s /
no `gray-100` fill against the CSS + component source (csp-telemetry-style
source assertion — unit env is `node`, no React renderer).
`tests/integration/ui/nav-loading.spec.ts` asserts the live computed
`animation-name` is `skeleton-pulse` (proves the CSS actually compiled +
applied, which the source test can't). A static screenshot under-represents the
effect — judge it at peak (base contrast) and trough (dim) separately, or in
motion.

**Seamless handoff (PR #95).** A list screen renders a skeleton TWICE in two
DOM trees: the route Suspense fallback (`loading.tsx` → `ListSkeleton`) during
the RSC fetch, then the page mounts and the **client** list (`ItemList` /
`SnippetList` / etc.) renders its OWN `ListSkeleton` during its `/api` fetch.
That swap is a remount, which caused two visible glitches ~300–1200ms in:
- **Pulse reset** — a CSS animation restarts at 0% (full opacity) on a fresh
  element (measured 0.25–0.65 opacity jump). Fix: `SkeletonPulseSync`
  (`src/components/SkeletonPulseSync.tsx`, mounted once in the root layout) pins
  every `skeleton-pulse` animation's `startTime` to the document-timeline origin
  via a `MutationObserver`, so a freshly-mounted skeleton is in the SAME phase as
  the one it replaced. Any new skeleton-strength work must keep this in mind:
  the phase is global, anchored to timeline 0.
- **Layout shift** — the Links `AddItemBar` isn't in the shared `loading.tsx`,
  so it popped in (~56px). Fix: the Links fallback (`(tabs)/loading.tsx`) now
  reserves the bar height with a placeholder, and the bar-less sibling tabs
  (`snippets`/`shared`/`archive`) get their OWN bare `loading.tsx` (rendering
  the shared `ListPageSkeleton`) so they don't inherit the bar. `loading.tsx`
  applies to a segment AND its children, so a per-route fallback needs an
  override file in each sibling.

`nav-loading.spec.ts` also asserts the pulse is anchored (`startTime === 0`).

Relates to [[project-ux-sweep]] (the loading.tsx-for-instant-nav work),
[[feedback_centralize_changes]], [[feedback_token_efficient_images]].
