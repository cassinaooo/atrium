---
name: project-ui-test-domains
description: Playwright UI suite is now ONE FILE PER FEATURE DOMAIN (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 9d47d904-de2f-4c84-af35-9352ae2bb909
---

PR #267 restructured `tests/integration/ui/` from **58 tiny specs → 19 domain
files**, each grouped into `test.describe` blocks by sub-feature. Assertions
preserved (AST-verified: 1062→1051; the −11 = 4 approved deletions [no-tags,
data-independent-example] + 2 view-tab de-dups + 5 true duplicates folded into the
snippet-action-icons test).

**The 19 domain files** (add a UI test to the matching one, don't create a new spec):
`collection` (home cards, card-actions menu, card visuals, archive/restore,
Collection a11y) · `reorder` (drag/touch, articles+passages+cross-type) ·
`reading-view` (passage overlay, reading-screen actions, edit back-nav, edge
padding) · `typography` (text-wrap + no-horizontal-scroll) · `snippets` (editor/
CRUD/markers) · `snippet-refine` (LLM refine + player lifecycle) · `audio-playback`
(queue, paragraph playback, background continuity, playback speed, TTS) ·
`sentence-seek` (sentence seek + highlight) · `continue-playback` · `sentence-refine-breathe`
· `sharing` (send flow + inbox/archive unification) · `lists` · `notifications`
(prompt/explainer + push subscribe) · `install-pwa` · `offline` · `settings-flags`
(settings, subscription, links/sr-gaps/display flags, mcp connector, haptics) ·
`mastbar-clearance` · `passage-sr` · `platform` (nav/loading, legal, instrumentation,
attribution cookie, route aliases, login).

**How to add a test:** find the domain file + describe (or add a describe). To cut CI
time, MERGE same-screen tests so multiple assertions ride ONE `page.goto` + one `uid`
wipe — the suite is CPU-bound on page-load + React hydration, so navigation count is
the lever (see [[project-playwright-parallel]]; `Run UI tests` was ~227s/234 tests).
**GOTCHA:** scope any `test.use` / `beforeAll` / `afterEach` to its OWN describe —
a file-scope hook (login's DISABLE_AUTH skip, subscription's payment_status reset,
haptics' vibrate stub, touch-reorder's mobile viewport) leaks across the whole merged
file otherwise. Convention documented in AGENTS.md (Test layout).

Big single-feature specs stay standalone (passage-sr, lists, continue-playback,
sentence-refine-breathe) — grouping ≠ forced mega-files. Relates to
[[feedback-test-quality]], [[project-ui-test-run-modes]].
