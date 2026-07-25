---
name: continue-playback
description: "Resume-from-last-sentence in the reading view: Listen→Continue + restart icon, persisted per snippet in localStorage."
metadata: 
  node_type: memory
  type: project
  originSessionId: 5c44f15c-e783-4c54-81be-03a3797c699f
---

PR #155 (`feature/continue-playback`): let the reader resume where they left off,
minimal UI change scoped to `SnippetView` (the only readable/listenable unit —
Articles have no in-app reader/TTS per [[atrium-v2-redesign]]).

**Persistence — localStorage, NOT DB.** `src/lib/playback-progress.ts` (pure seam,
mirrors `notification-storage.ts`): `loadLastSentence/saveLastSentence/clearLastSentence`
keyed `playback:last:<snippetId>` → `{seg, sentence}`, plus `hasResumePoint`/`listenMode`.
Resume position is inherently per-device → no migration/API/server hop (surgical); a
DB-synced version is a clean additive follow-up behind the same functions.

**"Last sentence played" capture.** Reuses the existing highlight loop — in
`SnippetView`'s `onHighlight` (the `useSpokenScroll` callback) we `recordMark(seg,
sentence)` **only while `isPlayingRef.current`** (a live ref, NOT added to onHighlight's
deps). So it records the furthest sentence audio actually reached. `recordMark` also
`setLastMark` (change-gated) so pausing mid-snippet flips the button live.

**Continue hooks the EXACT seam.** Button onClick when a mark exists →
`seekToSentence(mark.seg, mark.sentence, {via:"scrub", resume:true, hit:true})` → the
XState `playback-machine` REQUEST (see [[full-streaming-clip]]). **Use `resume:true`
(scrub-style), NOT `resume:false` (tap-style):** a tap assumes audio is already playing
at full volume and seeks live — from a PAUSED/staged or cold-idle start it would seek
but not fade-in/play (or the machine's fadeDownPause leaves volume at 0). `resume:true`
fades in and plays from the sentence whether cold or staged. Cold start also works via
`engRef.switchTrack`→`playQueue`.

**Docked-player redesign (owner follow-up, same PR).** Owner: "the player shouldn't
persist between passages; show the player (persistent wrt sentence) for the SPECIFIC
passage; no last sentence = hidden initially." Two parts:
- **Scope the MiniPlayer to the passage on screen.** Was `show = !!track &&
  isReadingRoute(pathname)` — showed ANY active queue on ANY reading route, so passage
  A's player bled onto passage B. Now `show = !!track && passageOwnsTrack(track.groupId,
  <id-from-pathname>)`. `passageOwnsTrack(groupId, id)` (pure, in snippet-audio.ts) =
  `groupId === id || groupId === 'refine-preview:'+id`.
- **Stage the player paused at the resume point on open.** New `primeQueue(tracks,
  startIndex)` in PlayerProvider dispatches `SET_QUEUE` with new `play?:boolean` flag
  =false → reducer `isPlaying: a.play !== false`; the load effects only auto-play
  `if(playingRef.current)`, so the queue LOADS PAUSED. On mount, if the passage has a
  resume mark (and isn't already the active queue), prime paused at `mark.seg` then,
  once that clip is active + `durationFinal`, `seek(seekTargetSeconds(w, mark.sentence,
  dur))` so the paused scrubber + highlight sit at the sentence (decision: keep the big
  Continue button too; opening a passage with history SWITCHES the player to it, pausing
  whatever played). `primeQueue` runs once per passage (`stagedRef`).

**No first-render scroll when staging.** Staging positions the highlight at the
resume sentence, which made `useSpokenScroll`'s nudge yank the view to that paragraph
on open. Fix: new `suppressScroll?` flag on the hook — paints the highlight but skips
the auto-nudge (placed AFTER the `seeking` branch so scrubber-drag still fast-follows).
SnippetView drives it via `stagedHold`, cleared the instant `state.isPlaying` turns true.
**TIMING GOTCHA (preview-only first miss):** the staged paragraph becomes the active
segment the INSTANT we `primeQueue` — before its audio length is known — so the nudge
fires immediately. `stagedHold` MUST be set at PRIME time, NOT in the durationFinal-gated
positioning effect: the silence-stub e2e has near-instant durationFinal so the late set
passed locally, but real cold TTS is seconds away → the preview still scrolled. e2e now
DELAYS the stub 2.5s and asserts the view stays at the top during the cold window
(positive-controlled — fails without the prime-time set).

**COLD-START STAGED-PAUSED HANG — fixed PR #159.** Staging gates everything on
`state.durationFinal` (the positioning seek above; and the docked `MiniPlayer`'s
`loading = !!track && (!durationFinal || seekUi.rendering)` → disabled play button +
"rendering" word). For a resume clip **>90s** streamed cold (no `X-Audio-Duration`),
`durationFinal` NEVER flipped while staged paused, so the docked player hung disabled
"rendering" **forever** — only Continue/Restart/tap-a-sentence un-stuck it. Root cause is
in the gapless engine (`audio-engine.ts` `pump()`): back-pressure stops appending once
`MAX_BUFFER_AHEAD` (90s) ahead of the playhead, which is parked at 0 while paused; nothing
re-drives the pump while paused (no `timeupdate`; the goal-driver only runs for an explicit
`setBufferGoal`), so a >90s active clip never finishes appending → no next-boundary/`endOfStream`
→ length never final. Interaction starts playback → playhead advances → `bufferedAhead`
drops <90 → pump resumes → clip completes → `durationFinal` flips. Fix (PR #159) is THREE
parts in `audio-engine.ts` + `SnippetView.tsx`:
(1) **never let back-pressure strand the ACTIVE clip mid-stream** (`activeStranded` exemption
in `pump()`: `appendingIndex === lastNotified && !isClipDurationFinal(active)`); bounded to one
clip, eviction backstop kept, no-op during playback + for later clips.
(2) **EMIT `onTime()` the moment a clip's next boundary is recorded** (`clipStarts.push`). The
exemption buffers the clip, but for a NON-last clip nothing else fires `onTime` while paused
(only `timeupdate`/`durationchange`/seek events do, and `endOfStream`'s durationchange only
covers the LAST clip) — so React's `durationFinal` would stay false forever even though the
engine knows the length. Call `this.onTime()` right after `streamClip(next)` (after streamDone
reset, so the re-entrant pump no-ops). Without this, last-paragraph resumes worked but
**non-last** resumes still hung — the common case.
(3) **don't clear `stagedHold` (scroll-suppression) on a bare `state.isPlaying` flip** — the
on-load staged seek can bounce the `<audio>` element through a transient `playing` event on
some platforms, which un-suppressed the follow-scroll for the FIRST staged seek and yanked the
view on open. Clear `stagedHold` only on USER TAKEOVER instead: `seekToSentence` (Continue +
sentence-tap) and `restartFromTop` each `setStagedHold(false)`. Owner-confirmed model: the
on-load PAUSED seek is fine; just block the scroll it triggers; Continue/Restart do the normal
seeks. Clips ≤90s self-resolve (buffer fully while paused) so this only bit long resume
paragraphs — which is why the short silence-stub e2e never caught it. Regression coverage:
`audio-engine-gapless.test.ts` (unit: >90s chunked cold stream finalizes paused, engine
SELF-emits onTime) + `coldstart-resume.spec.ts` (e2e: 125s `long-silence.m4a` fixture minted
via `pcmToFmp4`, non-last resume un-hangs paused, no scroll, Continue plays+follows).
Device-only nuances (real iOS `playing`-on-seek) still per [[reference-ci-audio-test-limits]].

**UI (preserve identity).** `.read-actions` row: bronze button keeps the `<Play/>`
glyph, label only flips `Listen`→`Continue` (decision: keep glyph, no new icon).
Restart = the EXISTING `Restore` circular-arrow glyph (atrium-icons.tsx, also the
archive-restore icon) as an `icon-btn` to the LEFT of the row, shown whenever
`canResume` (= `hasResumePoint`, so the very start (0,0) stays plain Listen).
`restartFromTop`: if the passage is already the active queue (staged), `playQueue(same
memoized tracks,0)` WON'T re-fire the engine's `[tracks]` effect (same array ref) and
`goTo(0)` is a no-op at index 0 → must `goTo(0)+seek(0)+resumePlayback()` explicitly;
else plain `play()`. Testids: `snippet-play`, `snippet-restart`, plus the existing
`mini-player`.

**Gotchas hit.** (1) Snippet pages 500 under `next dev` (known pg.ts toISOString
re-entrancy, see [[reading-ui-settle]]) → UI e2e MUST run on a prod build
(`npm run build` then `PROD=1 playwright test`). (2) eslint `react-hooks/set-state-in-effect`
fires on a DIRECT `setState` in a useEffect body — wrap the localStorage read in a
nested fn inside the effect (the NotificationExplainerGate pattern) to pass.
(3) Feature is alignment-orthogonal → e2e runs in estimate mode (CI default), no
`test-alignment` cookie needed; estimate mode makes `certain` true so the seek lands
deterministically.

Coordinated with the `scrubber-instrumentation` worker (both touch
player/SnippetView/request-to-play) — changes kept additive + localized.
