---
name: project-playback-speed
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: d6255527-20ec-48e3-bc5a-4983291d2f5c
---

PR #213 (feature/tts-speed-control): a **playback-speed control** on the docked
`MiniPlayer`. A `.mini-speed` **SQUARE** the EXACT size of the play button (38px,
bronze-OUTLINED, `border-radius:var(--radius)`=2px), right-aligned so
title/paragraph-count reclaim the row. Owner ruled it SQUARE not round: a hollow
CIRCLE beside the filled circular play button caused an optical illusion (perceived
mis-padding/misalignment); a square sits cleanly. **Replaced** the prev/next paragraph arrows
(`.mini-step`), which were **dropped entirely** (owner call — paragraph jumping
stays via tapping text + scrubbing); `next()`/`prev()` STAY in `PlayerProvider` for
the lock-screen/earbud mediaSession skip handlers.

- Cycle 1×→1.25×→1.5×→2×→3× (wraps). Source of truth: `src/lib/playback-speed.ts`
  (`PLAYBACK_SPEEDS`, pure `nextSpeed()`, localStorage key `playback:speed`, guarded
  like [[project-links-feature-flag]]/links-flag.ts; global, not per-snippet).
- Applied via `audioEngine.setPlaybackRate()` which sets BOTH `playbackRate` AND
  `defaultPlaybackRate` on the ONE shared `<audio>` + re-asserts on every clip
  `load()` (spec resets `playbackRate`→default on load, else a new paragraph drops
  to 1×). One native element prop → works for gapless MSE + native alike.
- Provider: `playbackRate` state hydrated via a **lazy useState initializer** (NOT
  a setState-in-effect — that trips the `react-hooks/set-state-in-effect` lint;
  safe from hydration mismatch because the label isn't in the DOM until a queue is
  active). `cyclePlaybackSpeed()` in the context value; `audio.speed` added to the
  `TelemetryEvent` union (diagnostic, Sentry-only, not in the PostHog allowlist).

**GOTCHA — the docked player is a POINTER-ONLY surface.** `SnippetView`'s AT-tap
rescue (`onDocClick`, `isRealPointer` in `src/lib/sr-reading.ts`, `minPressMs=25`)
SUPPRESSES synthetic sub-25ms clicks that land on `[data-testid="mini-player"]`
(they look like a TalkBack ACTION_CLICK on a `tabindex=-1` control). So a Playwright
`.click()` (0ms press) on ANY docked-player control (speed button, and the paragraph
taps) is EATEN — you must use **`.click({ delay: 40 })`** so the press reads as a
real pointer. A real finger tap (50–150ms) works fine on-device. Existing player
specs already use `delay:40` for this reason.

Related: [[project-audio-player]] (the engine/MiniPlayer), [[project-sentence-highlight]].
