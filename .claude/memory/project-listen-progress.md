---
name: listen-progress
description: '"{x}/{n} min listen" progress label derived client-side from the resume mark via planReading weights.'
metadata:
  type: project
---

Feature branch `feature/passage-progress`: the passage listen label became
"{x}/{n} min listen" — how far the reader has progressed alongside the total.

**{x} is an ESTIMATE, no new persisted state.** `src/lib/listen-progress.ts`
(`listenProgress`/`listenedFraction`/`formatListen`/`formatListenAccessible`)
turns the EXISTING per-device resume mark (`playback:last:<id>` = furthest
sentence audio reached, from [[continue-playback]]) into the label. The fraction
is cumulative `planReading` per-sentence **spoken-length `weights`** up to & incl.
the marked sentence ÷ total — the reader's OWN model, so it's faithful without
persisting a fraction, and existing marks light up immediately. Owner-approved
estimate; **client-side localStorage only** this PR (server sync is a clean
additive follow-up behind the same seam).

**Display rules (owner-confirmed):** unstarted (no mark, or mark still at (0,0) →
`hasResumePoint` false) stays the PLAIN "{n} min listen". In progress floors to 1
("1/n", never "0/n") and caps at n; finished (or a mark past the edited-down end)
reads "n/n". SR name mirrors it: "{x} of {n} minute listen".

**Surfaces (all three, kept in lockstep):** `CollectionRow` card meta
(`card-meta-text` testid) + its `cardAccessibleName` (now takes an optional
`mark`), and `SnippetView` reading-view meta (`read-listen` testid, reuses its
live `lastMark` so it climbs as you listen). `mcp-tools.ts` `listen_minutes`
stays total-only (it's length metadata, not a UI label).

**Live card refresh = a same-tab event.** A card is loaded once on mount and sits
UNDER the instant reading-view overlay, so it would go stale as you listen. Added
`playback:progress` CustomEvent to `playback-progress.ts` — `saveLastSentence`/
`clearLastSentence` dispatch it; `CollectionRow` subscribes via
`onPlaybackProgress(id, cb)` (id-filtered). SnippetView doesn't need it (its
`lastMark` state is already live via `recordMark`).

**Gotchas.** `next dev` 500s the collection/snippet APIs (the known pg.ts
`toISOString` re-entrancy) → cards never render, so validate on a PROD build
(`npm run build` + `npm run start`, point Playwright at it with `BASE_URL`).
DISABLE_AUTH `test-user` has an EMPTY collection (default-passage seeding is
bypassed for it) — seed a row to see the label. Event seam is jsdom-only in unit
tests (`// @vitest-environment jsdom`) since `window` is absent in the node env.
