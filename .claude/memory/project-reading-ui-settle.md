---
name: project-reading-ui-settle
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 8acfa708-a4a0-4b95-a92d-d86d44985b2a
---

PR #133 (branch `feature/reading-ui-settle`, off main) — settles the reading-view UX on
top of [[project-streaming-align-unify]] (#127). Builds on [[project-sentence-refine-breathe]]
/ [[project-sentence-highlight]] / [[project-forced-alignment]].

**#128 — stop PAINTING the char estimate on the scrubber before forced alignment lands.**
A freshly-active cold paragraph used to render scrubber snap-markers + the clip-time readout
from `alignedWeights(...) ?? estimate`, then visibly SHIFT them when alignment arrived. Fix:
WITHHOLD those surfaces until the paragraph SETTLES, then reveal the real values all-at-once.

**Human-checkpoint decisions (signed off before coding):**
- **Scope = scrubber markers + clip TIME only.** The spoken-sentence HIGHLIGHT deliberately
  KEEPS riding the estimate (owner's explicit choice — do NOT gate the highlight on settle).
  Owner added: show **`--:--`** for the time while unsettled (not the estimated time).
- **Reveal = per-paragraph, all-at-once** — gated on the CANONICAL alignment object (a 200
  from `/align`), NOT a streaming partial (a partial keeps growing its certain prefix, so
  markers would creep). So I gate on "got a 200", NOT on `sentenceStartCertain` per-sentence
  (per-sentence/progressive was REJECTED at the checkpoint).
- **Fallback = reveal the estimate** once the bounded poll EXHAUSTS (or the canonical is
  unusable/low-conf) — never hang in the withheld state.
- Estimate is the data FLOOR: audio always plays on it; the audio-certainty gate is a
  SEPARATE concern and UNTOUCHED. This governs only what is DRAWN.

**The rule (pure):** `src/lib/reading-settle.ts` `paragraphSettled(activeSegment, {enabled,
ready, exhausted})` = `activeSegment==null || !enabled || ready.has(seg) || exhausted.has(seg)`.
Unit-tested in `tests/unit/reading-settle.test.ts`. `!enabled` (estimate-only mode, incl.
CI's estimate specs) → always settled → paints exactly as before, so those specs are untouched.

**Wiring:**
- `useAlignment` now returns `{ alignments, ready, exhausted }` (was bare `Record`). `ready`
  mirrors `got` (canonical 200 in hand); `exhausted` = bounded poll gave up; a late 200 clears
  exhaustion. Both are STATE Sets so the reading view re-renders on the reveal. ONLY caller is
  SnippetView.
- `PlayerProvider` `seekUi` gained `settled: boolean` (defaults `true`).
- `SnippetView` computes `activeSettled` via `paragraphSettled` and publishes `{ snaps:
  settled ? activeSnaps : [], settled }` through `setSeekUi`.
- `MiniPlayer`: `timeReady = !loading && seekUi.settled` → time spans show `"--:--"` until
  settled; markers vanish (empty snaps → `snaps.length>1` false); **seeker DISABLED** while
  unsettled (`seekDisabled = loading || !hasDuration || !seekUi.settled`) because the only
  snap targets would be the HIDDEN estimated positions and there's no free-seek path. Flagged
  for review in the PR (alternative: keep enabled). Changed the duration placeholder from the
  old en-dash `–:–` to `--:--`.

**`scrub.settle` telemetry (added on owner request, commit 643a7d6):** the withhold→reveal
was pure UI state with NO telemetry, so logs couldn't confirm #128. `trackEvent("scrub.settle",
{seg, withheld_ms, source})` fires ONCE per active paragraph when it settles — `withheld_ms` =
how long the withheld scrubber was shown, `source` = `ready` (canonical landed) vs `exhausted`
(poll gave up → estimate revealed). Alignment-only (estimate mode never withholds); mirrors
`align.applied`'s once-per-seg `appliedReported` shape. Added to the `TelemetryEvent` union.
NOTE: the `seek.highlight` source stays `estimate` for sequentially-reached paragraphs (the
task's original "estimate disappears" expectation is VOID — highlight was scoped out).

**Invariants kept (verified untouched):** audio-certainty gate (`sentenceStartCertain` /
`seekToSentence` / resolver), breathing scope (`refiningSegments` = active + pending-seek),
`alignedWeights`/`trustBoundary` incl. the partial `audio_sec ≠ clip-total` handling.

**#129 (seg-126 wrong/short alignment) — investigation, NOT a code fix.** `planReading` and
`readingMarkdown` (`refined ?? body`) are FULLY DETERMINISTIC (pure fns of the snippet row —
no Date/random/ordering), and BOTH the page and the `/align` route compute segments from the
same `readingMarkdown(snippet)`. So a single clean build CANNOT disagree on segment indices
by construction → consistent with the stale-bundle / PWA-cache hypothesis (3 preview deploys
that session). No partial-apply edge found (a streaming partial only finalizes its last
sentence when audio_sec≈total, so "all-certain partial with small audio_sec" doesn't occur;
done=true refetches canonical anyway). The canonical re-verify (hard-reload stable alias,
replay seg 126, expect `align.applied seg=126 audio_sec≈85`) is DEVICE/PREVIEW-only — left
for that confirmation; tracked on #129.

**CI FLAKE FIXED (commit e97868b):** the UI job's `supabase/setup-cli@v1` `version: latest`
resolves the latest release via the GitHub releases API — an external SPOF that failed this PR
repeatedly (Supabase "Gateway Timeout", then GitHub "rate limit exceeded", worsened by my
re-runs) BEFORE any build/test. PINNED to `version: 2.107.0` in `.github/workflows/ci.yml`.
Bump deliberately. DON'T spam re-runs on a `latest`-resolution failure — it's rate-limit fuel.

**#130 (player scrub/pause desync) — UNTOUCHED.** Owner owns a dedicated pass; #128 does NOT
touch `player-queue.ts` / `audio-engine.ts`, so no collision.

**LOCAL DEV GOTCHA (pre-existing, NOT #128, cost time):** under `next dev`, every snippet
page 500s with `TypeError: base(...).toISOString is not a function` at `src/lib/pg.ts:83` —
a RE-ENTRANCY bug: the module is evaluated twice, and the 2nd eval's `types.getTypeParser(oid)`
returns OUR already-registered string-returning wrapper as `base`, so `.toISOString()` fails.
It breaks ALL snippet UI specs in dev. PROD build is single-eval → clean. So validate UI specs
against a PROD build: `npm run build` then start `npm run start` (set DISABLE_AUTH=true +
NEXT_PUBLIC_SENTRY_DISABLED=1 + the throwaway VAPID_* from playwright.config) and point
playwright at it with `BASE_URL`. (`PROD=1 npx playwright` died exit-144 here; the BASE_URL +
manual prod server path worked: full UI suite 113 passed / 2 skipped.) Port 3000 was already
busy on this VM — check `lsof -i :3000`.
