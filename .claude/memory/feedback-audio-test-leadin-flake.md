---
name: feedback-audio-test-leadin-flake
description: How UI audio/playback Playwright tests must synchronize to avoid the SR-lead-in flake class (PR #209)
metadata:
  type: feedback
---

UI audio-playback specs must synchronize on **playback actually starting**, not on
`duration` being known. Two flake patterns, both fixed in PR #209 (CI de-flake):

1. **Freeze-on-`duration>0` races the SR lead-in beat (#201).** After clicking play,
   `startWithLeadIn` (`SnippetView.tsx`) defers the element's `.play()` by a
   `setTimeout` of `leadInMs()` (~1s / 0.7s), but the element's `duration` becomes
   finite almost instantly. A test that does
   `waitForFunction(() => a.duration>0)` then `a.pause(); a.currentTime=0` freezes
   DURING the lead-in window; the timer then fires ~1s later, resumes the ~0.5s
   silence clip, it ends, and playback advances to the next segment/sentence — a
   legitimate state the assertion rejects. **Fix:** add `&& !a.paused` to the wait
   (playback has truly begun; the lead-in won't resume the element again). #201
   added this guard to the freezes it touched but MISSED
   `sentence-refine-breathe:121` (the dominant flake, 5/6 CI runs),
   `sentence-highlight:18`, `sentence-seek:101`. `playViaButton` in `passage-sr` and
   the AUDIO-GATE test already do it right — copy that.

2. **Rapid pause→resume clobbered by the async `pause` event.** `el.pause()` flips
   `el.paused` SYNCHRONOUSLY, but the element's `pause` EVENT fires a task later, and
   the player's `onPaused` feedback (`PlayerProvider` element `pause` → dispatch
   `PAUSE`) rides that event. A test gating the resume Enter on `el.paused===true`
   presses resume before the event drains; the stray `PAUSE` lands AFTER the resume's
   `PLAY` intent and aborts the in-flight `engine.play()` (`onPlayError`,
   `audio-engine.ts:806`) → stuck paused (~10-15%, `passage-sr:237`). **Fix:** arm a
   one-shot `pause`-event listener and `waitForFunction` on it before resuming. A real
   user's reaction time always lets it drain — this is a test-only race, not a
   product bug (though the same clobber theoretically hits a sub-frame double-tap).

**Why:** these fail on unchanged code because they're timing races, not logic bugs.
**How to apply:** for any play→freeze/seek/toggle spec, wait for `!a.paused` (start)
and, before a rapid re-toggle, wait for the prior transition's element event to
drain. Verify with a prod-build loop (`PROD=1 playwright ... --repeat-each=20-40
--workers=4`) — dev-mode `next dev` 500s on snippet pages. Related:
[[project-passage-sr-experience]] [[project-audio-player]] [[project-continue-playback]].
