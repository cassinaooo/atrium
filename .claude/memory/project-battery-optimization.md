---
name: battery-optimization
description: "Where the client energy goes in the reading+listening loop, how to profile it, and the fixes that landed (PR feature/battery-optimization)."
metadata:
  type: project
---

Client battery/CPU work in the core reading+listening loop, and the fixes that
landed on `feature/battery-optimization`. Relates to [[audio-player]],
[[instant-passage-overlay]], [[continue-playback]], [[scrubber-instrumentation]].

**No client-side audio DECODING exists** (a recurring assumption — it does not
hold). The client `fetch()`es pre-encoded fMP4 and hands the raw bytes to
`SourceBuffer.appendBuffer` / `<audio>.src` (`audio-engine.ts`); the browser's
native, hardware AAC decoder plays it. No Web Audio API anywhere. The `vo-aacenc`
WASM **encoder** is server-only. So there is **nothing to offload** for battery —
playback decode must happen on-device and is HW-accelerated. Don't re-propose
"move audio decode to the server."

**Where the energy actually went (measured, prod build, CDP Performance +
patched rAF, Fold-6 viewport):**
- BEFORE, docked passage **PAUSED**, 4s window: rAF **121/s** (two 60fps loops
  running for nothing), scriptMs 52, taskMs 97.
- BEFORE, **PLAYING**, 4s: scriptMs 144, taskMs 412.
- AFTER: PAUSED → rAF **0/s**, scriptMs 0, taskMs 1. PLAYING → scriptMs **48**
  (−67%), taskMs 313.

**The hotspots (ranked) + fixes:**
1. `useSpokenScroll` ran a **60fps rAF whenever a passage was docked** — gate is
   `following = activeSegment != null || override != null`, INDEPENDENT of
   isPlaying, so it ran full-tilt while PAUSED, doing a full-document
   `querySelectorAll` self-heal (`applyRefining` walked every `[data-sentence]`)
   every frame. Fix: the loop **self-stops** when idle (`shouldContinueSpokenLoop`:
   playing || seeking || nudging || override || suppress || userIdlePending) and a
   commit re-wakes it (`wakeRef` called from a no-dep effect); highlight/refining
   moved to a **change-driven self-heal effect** (re-applies `appliedRef` on each
   commit) so the rAF needn't repaint every frame; `applyHighlight` deduped on key.
2. **Two always-on interval timers for the whole app session**: the engine's 250ms
   time-poll (`audio-engine.ts`) and PlayerProvider's 400ms freeze detector. Both
   created once, torn down only on unmount → ~6.5 CPU wakeups/sec on idle Home.
   Fix: poll starts on `playing`/stops on `pause`/`ended`/`error`; freeze detector
   gated on `isPlaying` (both wedge kinds need intent-to-play).
3. **Per-`timeupdate` re-render of the whole reader**: `currentTime` lived in the
   player reducer, so a ~4–8Hz report re-rendered PlayerProvider + `SnippetView`
   (2.3k lines). Fix: the playhead moved to an **out-of-React store**
   (`src/lib/player-clock.ts`); onTime writes it (no render) and dispatches the
   reducer only for low-freq clip metadata (`META`: duration/durationFinal/cached),
   deduped. MiniPlayer subscribes via `useSyncExternalStore`; the rAF loops read
   `clock.getTime()` with no subscription; SnippetView briefly subscribes only
   while a post-seek hold is pending (to release it on catch-up).
4. MiniPlayer knob rAF gated on `playing || dragging` (was 60fps while paused).
5. Removed a TEMP per-highlight-change `document.querySelector`+`textContent` PII
   telemetry read on the hot playback path.

**GOTCHA — the delicate part is the paused-idle loop stop.** Three transient
states MUST keep the loop alive or a pending follow-scroll nudge is stranded (all
caught by e2e): STAGED (`suppress`), an `override` pin (tap/resume), and the
**user-idle suspension window** — the Play tap's own pointerdown suspends the
follow-scroll for `USER_IDLE_MS`, and a short/fast clip (3× + 0.5s fixture) can END
mid-suspension, so the owed nudge only fires after the window lapses; the loop must
outlive playback there. Hence `userIdlePending` in `shouldContinueSpokenLoop`.

**How to profile this loop:** prod build (dev `pg.ts` 500s snippet pages), open a
passage, patch `window.requestAnimationFrame` to count callbacks, and read CDP
`Performance.getMetrics` `ScriptDuration`/`TaskDuration` deltas over a PLAYING vs a
PAUSED window (wait >`USER_IDLE_MS` after pausing to measure true idle). Regression
guard: `audio-playback.spec.ts` → "Battery — quiet when paused" asserts rAF stops
(<20 frames/1.5s) after a paused settle.
