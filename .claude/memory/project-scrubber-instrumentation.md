---
name: project-scrubber-instrumentation
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: c3487cd7-7ac7-48e4-88b6-ca45c7ad7893
---

Branch `feature/scrubber-instrumentation` off main, **PR #154**. Step A of the
"iterate the scrubber until correct, but FIRST make it observable" task. Builds on
[[project-sentence-highlight]] (seek.*/scrub gesture), [[project-full-streaming-clip]]
(XState playback machine #145, the structural #130 fix), [[project-reading-ui-settle]]
(scrub.settle), [[reference-sentry-logs]].

**Stable preview alias:** `reader-app-feature-scrubber-instrumentation.vercel.app`
(Brave Shields DOWN — see [[feedback-pr-preview-url]]).

**Step-1 checkpoint decisions (owner signed off via AskUserQuestion before any code):**
- Namespaces are **ADDITIVE** — add `audio.*`/`scrub.tap`/`highlight.scroll`, keep all
  existing `seek.*`/`scrub.settle`/`align.*` untouched (no log-continuity churn).
- A **TAP on the scrubber bar SEEKS** to the tapped point (snap to nearest sentence).
  This was ALREADY the behavior: a click on the `<input type=range>` track makes the
  browser jump the thumb → fires `onChange`→`onDrag`→release seek. So decision #2 needed
  NO behavior change — just naming the path (`scrub.tap`).
- KEEP the temporary PII (tapped/highlighted sentence TEXT in seek.tap/seek.highlight)
  this debugging round (re-gate later — the long-standing follow-up in sentence-highlight).

**What landed (all ADDITIVE telemetry; estimate mode byte-for-byte unchanged):**
- **`audio.*` — the previously-INVISIBLE audio-element lifecycle.** play/pause/seek/
  stall/ended were reducer-only (`PLAY`/`PAUSE`/`ENDED`/`TIME`) + at most an error-only
  breadcrumb → NOT queryable. Now emitted as structured logs from the engine callbacks in
  `PlayerProvider`: `audio.play`/`audio.pause`/`audio.ended`/`audio.error`/
  `audio.track_change` (driver=engine); `audio.stall` (NEW engine `onStall` bound to
  `waiting`+`stalled`, throttled 500ms — where a frozen scrubber hides); `audio.seek`
  (context + lock-screen `seekTo`, from/to); `audio.request` (a tap/scrub request-to-play
  entered the playback machine, with `via`+`fromState`+deferred); `audio.certain` (a
  deferred non-zero jump landed on a REAL aligned start = the audio-certainty gate
  cleared, emitted in the resolver `land` when !estimated && !capped && sentence>0). All
  carry seg/clip/clipTime via a `audioCtx()` helper reading a mount-stable `liveRef` (the
  callbacks register once, so they read refs, not stale state). No transcript text.
- **`scrub.tap`** (MiniPlayer) — a finished gesture CLASSIFIED tap vs drag. New pure
  `classifyScrubGesture({movedPct,dragSamples})` in `sentence-seek.ts` (TDD, failing-first
  unit tests): drag iff `dragSamples>=2 && movedPct>=3%`, else tap (a bare grab = 0
  samples, or a single click-to-jump = 1 sample even if the thumb jumped far). Kinematics
  tracked via `downPctRef`/`dragCountRef`/`maxMovedPctRef` (survive the 200ms drag-flush,
  which empties `dragSamplesRef`). Logged on the tap branches of `commit()`.
- **`highlight.scroll`** — where a highlight change scrolled to (from/to/mode), so "where
  it scrolls to while holding the scrubber" (mode=seek) is legible vs normal follow.
  `useSpokenScroll.onHighlight` now also carries `scrollTarget`/`scrollFrom`/`mode`
  (`seek`|`follow`|`idle`), computed at the highlight-CHANGE point in the rAF loop.

**GOTCHA re-confirmed (cost would-be preview confusion): the Sentry log reader renders
only string/number attrs, booleans come back `null`** (see [[reference-sentry-logs]]). So
any FILTERABLE bool must be a string: `audio.stall.durationFinal` → `"final"|"growing"`;
`audio.request.resume/deferred/certain` → `"1"|"0"`. Numbers (seg/clipTime/from/to/code)
read fine individually — so unlike seek.*, the audio.* events don't all need a packed
`info` string (scrub.tap/highlight.scroll have one anyway for the gesture trail).

**STEP B — first desync the instrumentation CAUGHT + fixed (commit f835b38).** Preview
session: 3 quick taps on one paragraph's scrubber (s4, s6, then BACKWARD to s2). AUDIO
was correct every time (`scrub.tap samples=1` classified all 3 as taps; `audio.seek`→
`audio.play` landed on the exact tapped sentence; no `seek.timeout`). BUT the
`seek.highlight`/`highlight.scroll` trail showed the spoken-sentence highlight briefly
flash a STALE sentence (`src=override`) after each tap — the PRIOR tap's target / pre-seek
position (tap→s4 flashed s0, →s6 flashed s5, →s2 flashed s6). Root cause: `postSeekHold`
(the "respect the click" highlight pin) is React state set a render LATE by the seek's
land(); a rapid second tap leaves the PREVIOUS tap's hold in state for a frame, and once
the new BACKWARD seek drops `currentTime` below that stale target, `holdActive`'s
estimate-caught test (`caught >= sentence`, which is trivially true coming from above)
RE-ACTIVATES the stale hold → pins the old sentence until the new postSeekHold lands. Fix:
gate the hold on matching the LATEST requested seek, tracked in `lastSeekTargetRef` set
SYNCHRONOUSLY in `seekToSentence`; extracted the override priority + staleness into pure,
unit-tested `src/lib/seek-override.ts` (`resolveSeekOverride` + `holdIsCurrent`). CONSERVATIVE
— a mismatched hold only ever becomes inert, never wrongly active, so the single-tap respect-
the-click is unchanged (land sets postSeekHold == latest target same batch). RULE: any
"respect the click" pin keyed on async React state must be guarded against a rapid re-tap —
compare against a synchronously-set latest-target ref, or the previous target re-pins.
RESIDUAL to watch on re-test: a second flash source — `holdActive`'s `caught >= sentence`
release is FORWARD-biased, so a backward tap could also briefly show the stale playhead via
`src=estimate` (NOT observed — all 3 flashes were src=override, which the fix kills). Confirm
on preview: repeat the 3-tap (incl. a backward tap) and expect no stale-sentence flash.

**STEP B fix #2 — "highlight out of whack" (commit a0d7f34).** User reported the highlight
broken; the new logs pinned it. Preview session (22:07–22:11): after scrubbing a paragraph,
the spoken highlight STUCK on each paragraph's LAST sentence through ~3 min of pure listening
— every `seek.highlight` was `src=override` at `{activeSegment, s7}`, NO `src=estimate`,
re-asserting at each `audio.track_change` (auto-advance); a later fresh session was healthy
(`src=estimate` worked). DISAMBIGUATION GOTCHA: a `feature/continue-playback` (#155) preview
deployed 6 min earlier and preview env intermixes all deploys with NO release discriminator —
BUT the session emitted `scrub.tap`/`audio.*`/`highlight.scroll`, events that exist ONLY on
this branch, so it was self-evidently THIS build (per [[reference-sentry-logs]] "a brand-new
event name is self-isolating" — use my new namespaces to attribute a session). Root cause:
`resolveSeekOverride` honoured `seekUi.previewSentence` (the drag-preview-the-finger highlight)
REGARDLESS of whether a gesture was active. A `previewSentence` left set after the gesture
ended (logs showed `highlight.scroll mode=follow/idle` → `seeking` was already FALSE — a
partial-clear race: `seeking:false` applied but `previewSentence` re-set/not cleared) kept
pinning the highlight; since the override uses `activeSegment`, it followed playback into every
new paragraph and froze on `s7`. Fix: the drag-preview override now applies ONLY while
`seeking` is true (a stale preview with no active gesture → ignored → estimate drives the
highlight); also clear `previewSentence` on scrub grab. RULE: an ephemeral gesture-preview
override MUST be gated on the gesture being active — never honour leftover preview state, or it
pins across auto-advances. (Residual not-yet-needed: a `seeking`-stuck-TRUE leak would defeat
the gate — would need pointer-capture / onPointerCancel cleanup; NOT observed, seeking was
false here.) TEST GOTCHA (CI red, fixed 7bc7759): the drag-preview e2e
(`sentence-seek.spec.ts` "previews the dragged sentence") drove the scrubber with an `input`
event ALONE — no `pointerdown` → `scrubStart` never ran → `seeking` stayed false → the new gate
(correctly) ignored the preview → red. A scrubber-drag e2e must now fire `pointerdown` first
(→ scrubStart → seeking=true) + wait for `.scrub-marker` (scrubStart no-ops until snaps
publish), mirroring the passing "releasing the scrubber" sibling test.

**STEP B item #3 — PLAYER FREEZE under rapid scrub-tapping (IN PROGRESS, diagnostics commit
4cb992c; owner chose "investigate on preview first" before recovery).** Instrumentation caught
it: user scrub-tapped 4× in ~50s (s3→s2→s1→s4), each `pause→seek→resume`, and EVERY post-seek
`audio.stall` landed in an ALREADY-buffered region (`buffered=142`, clip 77s — element enters
`waiting` on seek despite data present). Then `audio.pause@56.1` (no gesture) → **64s of total
silence, ZERO `audio.*` events, only `seek.highlight` firing** = the audio ENGINE wedged while
the UI/highlight stayed alive. This is the #130 player-desync class. CRITICAL: NONE of this
PR's changes touch the audio engine / seek-play path (highlight-override + telemetry only) — the
instrumentation REVEALED a pre-existing gapless-engine wedge, didn't cause it. Suspected
mechanism: `el.play()` rejects (AbortError) when a scrub's `pause()` interrupts an in-flight
play; engine SWALLOWS it (`audio-engine.ts play().catch`), element stays paused while
`state.isPlaying` stays true, and the isPlaying effect only re-fires on CHANGE → nothing
re-asserts play → frozen (+ the gapless SourceBuffer may need a rebuild to un-stick after rapid
seeks). DIAGNOSTICS ADDED (additive, no behavior change) to pin the exact wedge before writing
recovery: `audio.play_blocked` (new engine `onPlayError` off the play().catch → reason/name +
el state), `audio.wedge` (PlayerProvider watchdog: intent=play but el.currentTime flat >1.5s &&
paused-or-low-readyState-not-seeking → emit ONCE with readyState/networkState/paused/seeking/
flat_ms/buffered), and `audio.stall` enriched with the same el state. NEXT: reproduce on
preview, read `audio.wedge`/`audio.play_blocked`, then write targeted recovery (likely a
play-wedge watchdog that re-asserts play / `rebuildCurrent()` — the existing seek-wedge pattern).
Device/preview-only (CI CDP freeze is a no-op — see [[reference-ci-audio-test-limits]]).
FIRST PREVIEW REPRO (23:22) refined it (commit 904ac89): the post-seek stalls are
`readyState=4 paused=0 seeking=0 buffered=150` — i.e. the element claims fully-ready + playing
yet fires `waiting`, AND after the freeze `audio.pause` fires → reducer `isPlaying=FALSE`, so an
`isPlaying`-gated watchdog never watches the user's restart (the restart tap `seek.tap seg2`
produced ZERO `audio.*` — engine ignored it). v2 watchdog is ALWAYS-ON + intent↔element:
`kind=intent_paused` (playingRef wants play but el.paused >1.2s) | `kind=stalled_playing`
(el not-paused, not-seeking, currentTime frozen >2s). Plus `audio.intent` (play/pause BUTTON,
action/via) so a dropped restart press is explicit. REPRO RECIPE to capture: rapid-scrub to
freeze, THEN press Play + tap a sentence. INTERMITTENT: a later repro session (00:20) did
NOT freeze — every tap/scrub/Play-button press produced the expected `audio.*` (cross-paragraph
taps to seg3/seg5 played, the Play button recovered paused→playing), no `audio.wedge`. So the
wedge is a timing-sensitive race that doesn't always trigger; the diagnostics stay deployed to
catch the next occurrence.

**MERGED main (#155 continue-playback + #156 brand-identity) into the branch (merge 43e8e64).**
Conflicts in the 2 shared player files (PlayerProvider + useSpokenScroll auto-merged): MiniPlayer
import (keep BOTH `classifyScrubGesture` + main's `passageOwnsTrack`); SnippetView `onHighlight`
body (keep BOTH my `highlight.scroll` trackEvent AND #155's `if (isPlayingRef.current)
recordMark(...)`, deps `[segments, state.duration, recordMark]`). GOTCHA: #156 DELETED the
`/api/icon` route → a STALE `.next/types/.../route.ts` validator makes local `tsc` fail until
`rm -rf .next` (CI fresh-builds, clean there). Post-merge gates: tsc 0, lint 0, 631 unit (incl.
#155's), 183 api, build ✓. NOTE: #155's docked-player scoping (`passageOwnsTrack` gate) +
resume-staging now live on the branch — the next freeze repro runs against that combined player.

**INFRA: pinned the Vercel CLI in preview-deploy.yml (commit 15da6ca).** The merge's Preview
deploy FAILED — NOT a code issue: the job ran unpinned `npx vercel` (=latest) for pull/build/
deploy/alias, and `latest` advanced to a just-published version mid-run whose tarball wasn't on
the registry yet → `npm error ETARGET No matching version found for vercel@54.15.0` (the first
npx had installed 54.14.5 fine). Same latest-resolution SPOF the repo already pins setup-cli for
([[project-full-streaming-clip]] / [[project-reading-ui-settle]]). Fixed: pinned all 4 calls to
`npx vercel@54.14.5` (known-good; npx reuses the one cached install). Bump deliberately. RULE:
preview-deploy `npx vercel` must stay pinned — a `latest` race can fail an otherwise-green deploy.

**STEP B fixes #4 + #5 (commit e5a761c) — scrubber↔audio sync, from preview logs.**
(4) TAP doesn't scroll the sentence into view "from afar" (only a HOLD did). `useSpokenScroll`'s
user-idle guard (`now()-userAt<USER_IDLE_MS`) treats a tap's own `pointerdown` as a content
scroll and SUPPRESSES the nudge — but a tap/seek is NAVIGATION. Fix: bypass the user-idle guard
when an `ov` override (tap/seek) drives the highlight (`if (!ov && now()-userAt<USER_IDLE_MS)`),
so the tapped sentence nudges to top; still one-shot (nudgedKey) so it won't fight a later manual
scroll. A HOLD already bypassed via the `seekingNow` branch — hence "only scrolls while I hold".
(5) SEEKER KNOB runs ahead of audio then snaps back. The knob is EXTRAPOLATED between ~4Hz time
samples assuming continuous 1x (`live = playingRef ? s.time + (now-s.at)/1000 : s.time`), but
the logs show `audio.stall` (waiting, readyState=4 paused=0) after nearly EVERY seek while
isPlaying stays true → uncapped extrapolation slid the knob over the frozen audio → snap on the
next real sample. Fix: cap to `MAX_EXTRAP_S=1` past the last sample (mirrors useSpokenScroll's
MAX_EXTRAPOLATION_S). RULE: never extrapolate playhead/pointer position unbounded — a `waiting`
stall freezes audio while isPlaying stays true. (Stronger option if 1s residual shows: freeze on
a real stall signal via player state; not needed — preview stalls recover <1s.)

**STEP B fix #6 (commit ab73e3d) — knob = pure visual echo of audio (owner spec).** Owner
ruled the seeker knob: (1) visual cue ONLY, controls nothing (the bar's pointer down/move/release
is the control); (2) always follows audio = % of the clip the last-played bit reached; (3) NO
edge cases; (4) hide while holding the bar. So REMOVED `dragRef` (knob trailing the finger) +
`commitHoldRef` (the post-seek pin + snap-back). The rAF now positions fill+knob from the AUDIO
position only (capped extrapolation, fix #5). fill/knob first-paint = `audioPct`
(=state.currentTime), NOT the drag — `sliderPos` (drag ?? currentTime) now only feeds the
invisible `<input>` control + the time readout. Knob hidden while `holding` (`drag != null ||
seekUi.seeking`) — the seek PREVIEW is the highlighted sentence, not a draggable knob. Seek
control (scrubStart/onDrag/commit→scrubCommit) UNCHANGED. Consequence the owner accepts: when
audio freezes, clock+knob stop (knob honestly follows audio). RULE: the knob/fill are audio
echoes, never a control surface or a held state — don't reintroduce drag-follow/commitHold.
Tests only assert `.scrub-marker` (kept), never knob/fill position, so e2e unaffected.

**STEP B fix #7 (commit c54e0a9) — REFINED the knob (corrects fix #6's over-hide).** Owner
clarified the intent: the knob should be VISIBLE during a hold and PREVIEW where a release will
land (not hidden, and not the pointer-down position). Fix #6's `hide-while-holding` also had a
bug: the knob disappeared and NEVER came back (the `!holding` gate stuck → likely `seeking`/`drag`
not clearing in some path). Fix: knob ALWAYS renders (when `!loading`); the rAF draws the knob+fill
at the SNAPPED drag target while holding (`dragRef ?? audioLive`) — discrete chapter-stepping,
dark fill to its left — echoing audio otherwise. So all three cues (highlight via
seekUi.previewSentence, knob/pointer, bar fill) preview the expected landing during a hold. React
first-paint uses `sliderPos = drag ?? currentTime` = what the rAF draws (no React↔rAF flicker).
Still NO commitHold/snap-back; on release audio seeks to target + the echo follows (a possible
~2-frame transition for immediate cache-hit seeks — re-add a convergence hold ONLY if the owner
reports a release flash). RULE: knob/fill = expected-landing preview while holding, audio echo
otherwise; never a control surface.

**STEP B item #3 — FREEZE ROOT-CAUSED + auto-recovery (commit f483150).** The intermittent
freeze reproduced and the v2 watchdog pinned it: `audio.wedge kind=stalled_playing clipTime=22.9
readyState=4 networkState=2 paused=0 seeking=0 flat_ms=2811 buffered=153` — the gapless
MediaSource element is "playing", fully ready+buffered, NOT seeking, yet `currentTime` is FROZEN.
Timeline: follows a scrub-release seek that REBUILT the track (`audio.seek 0->22.9`). KEY: play/
pause + sentence/paragraph transitions DON'T clear it because they reuse the SAME wedged
SourceBuffer (a buffered cross-paragraph jump is `goTo`, not a rebuild). Also note: `currentTime`
frozen while the UI's activeSegment/snaps (black markers) still advance on taps — the desync the
user sees. RECOVERY (in the always-on watchdog): on a SUSTAINED wedge (>3.5s; ~2.8s stalls self-
clear, so wait first) — `intent_paused`→re-assert `play()`; `stalled_playing`→`setQueue` at the
current index (FRESH MediaSource = the only lever) + reseek to the frozen `currentClipTime()` +
play. Cooldown 6s, cap 3/episode, reset on resume. Uses `engineIndexRef`/`liveRef.tracks` (NOT
`state.*` — the watchdog effect is mount-once → stale). New `audio.recover` telemetry
(kind/method/pos/attempt). DEVICE/PREVIEW-only to confirm the rebuild actually un-sticks it; read
`audio.recover` + whether `audio.play`/advancing follows. RULE: a frozen-clock gapless element is
only cleared by a fresh SourceBuffer (rebuild), never a seek/toggle on the same MediaSource.

**STEP B item #3b — SECOND freeze mode = `timeupdate` STALL (commit 8da1ddd, THE deterministic
one).** Distinct from the `stalled_playing` el-frozen wedge: here the gapless MSE element keeps
PLAYING (el.currentTime advances — logs' `engine.currentClipTime()` progresses seg-by-seg) but
stops firing `timeupdate` after a seek. The watchdog NEVER fires (it reads el.currentTime → sees
advancing) and `audio.recover` never engages. SYMPTOM: clock/knob/grey `.scrub-fill`/sentence
highlight all freeze together — because ALL of them derive from ONE value `state.currentTime` ←
`onTime` ← the `timeupdate` event. The BLACK MARKERS stay live because they ride a DIFFERENT event
(`seekUi.snaps` ← activeSegment ← `TRACK_CHANGED`/onTrackChange) — which is the user's tell
("markers update paragraph-to-paragraph, clock frozen"). (Owner's earlier "grey bars synced
perfectly while the knob vanished" in c54e0a9 was unrelated — same source as the knob; the knob
was just render-hidden by a `!holding` gate, a visibility bug not a sync one.) FIX: a 4Hz fallback
poll in the engine (`setInterval(pollTime, 250)`, cleared in destroy) re-reports el.currentTime
while playing, independent of `timeupdate`, so `state.currentTime` (hence clock/knob/fill/
highlight) stays truthful. `timeupdate` now routes through `onTimeupdate` (timestamps it); the
poll flags a real stall once/episode via `onTimeupdateStall` → `audio.timeupdate_stall`.
RULE: never feed the UI clock from `timeupdate` alone — it stalls after MSE seeks while playback
continues; poll el.currentTime. DEVICE/PREVIEW-confirm: clock no longer freezes + read
`audio.timeupdate_stall`.

**STEP B fix #3c — scrubber reads engine.currentClipTime() DIRECTLY (commit 75af916, owner-chosen
simplification).** After the timeupdate-stall diagnosis the owner asked to "take away the
complexity": the MiniPlayer rAF now reads `clipTime()` (= `engine.currentClipTime()` = el.currentTime
mapped per clip) EVERY frame instead of sampling `state.currentTime` and extrapolating between the
~4Hz updates. So the knob/fill are the LITERAL audio position at 60fps — can't disagree with
playback, doesn't ride the dispatch chain a flaky `timeupdate` can stall. REMOVED: `sampleRef`,
`playingRef`, the wall-clock extrapolation + `MAX_EXTRAP_S` cap. KEPT (gesture logic, unchanged):
`dragRef` (hold → snapped-target preview), `releaseHoldRef` (release-hold convergence, now vs the
real position). `clipTime` mirrored in `clipTimeRef` via an EFFECT (NOT during render — the lint
rule "Cannot access refs during render" forbids render-time ref assignment; use an effect).
`currentClipTime()` returns 0 only when there's no element (safe; clip boundaries read ~0 correctly),
so no guard needed. NOTE: `state.currentTime` is STILL poll-fed (fix #3b) for the clock readout +
the sentence highlight — only the scrubber knob/fill stopped depending on it. RULE: for a 60fps
position UI, read the engine's real time per frame; don't sample+extrapolate a 4Hz React value.

**STEP B item #3d — the REAL scrubber-freeze root cause = the GAPLESS PER-CLIP MAPPING goes
stale (investigating, diagnostic commit 8d3dd04).** Owner-confirmed shape (key!): the AUDIO plays
FLAWLESSLY (global MSE timeline `el.currentTime` advances), but the clock + slider freeze and ONLY
A PAGE RELOAD clears it. Both the slider (now reads `clipTime()` directly, fix #3c) AND the clock
(`state.currentTime` ← onTime, poll-fed fix #3b) read the SAME per-clip mapping:
`currentClipTime() = el.currentTime − clipStarts[localClip(el.currentTime)]`. So the freeze is that
MAPPING going stale — NOT the audio, NOT the UI read. This supersedes the earlier
timeupdate-stall theory as the PRIMARY cause (timeupdate-stall IS real — `audio.timeupdate_stall`
fires — but it's secondary; the dominant "scrubber won't agree" is the per-clip desync). The poll
fix #3b and the direct-read #3c are still correct (they remove the timeupdate dependency) but
DON'T fix this — both consume the bad mapping. Couldn't localise from code (`clipStarts.push` is
gated once-per-clip at the buffered-clip-complete path). DIAGNOSTIC: pollTime now detects "global
advancing but `currentClipTime()` frozen" and dumps the gap state (`clipStarts`/k/start/
lastNotified/baseIndex) via `onClipTimeStuck` → `audio.clip_time_stuck`. Deterministic repro
(every scrub), so ONE read pins it. NEXT: read `audio.clip_time_stuck` info on preview → fix
`localClip`/`clipStarts` (suspect: clipStarts accumulating entries near the playhead, or
baseIndex/clipStarts desync after seek-rebuilds, so localClip returns a k whose start tracks t →
per-clip ≈ const). The fix must NOT interrupt the (flawless) audio — a rebuild would hiccup it.

**STEP B item #3e — scrubber freeze STILL UNSOLVED, narrowing (heartbeat commit 3da8403).** The
per-clip-mapping theory (#3d) was WRONG: `audio.clip_time_stuck` = 0, and `audio.stall` reports
sensible advancing `clipTime` + `durationFinal:"final"` — so the engine's `currentClipTime()`
ADVANCES. Owner-confirmed VISUAL (key): NOT the loading state (normal bars, REAL frozen time like
0:26, bronze knob present-but-frozen, play button TOGGLES fine) — so it's NOT
`seekUi.rendering`/`pendingSeek`/`durationFinal`. Both the knob (reads `clipTime()` directly) and
the clock (`state.currentTime`) freeze at the SAME real value, audio "plays flawlessly", reload-only
fix. This is logically contradictory (engine clip advances → knob should move), meaning a wrong
assumption remains. Added a TEMP ~2s `audio.heartbeat` (el.currentTime raw global + currentClipTime
+ state.currentTime + paused/seeking/readyState; fires EVEN during a stuck `seeking`, which the poll
now skips for the stall-detections but not the heartbeat) to capture the frozen WINDOW continuously
(event-driven audio.* don't fire while untouched). NEXT: owner repros (scrub→freeze→WAIT), read the
heartbeats across the frozen span: if elTime advances but knob/stateTime frozen → UI/rAF layer (or a
stuck `seeking` freezing the poll — note I'd added an `el.seeking` poll guard in #3b that could do
this); if elTime frozen → audio actually stalled (owner's "plays fine" = general). REMOVE heartbeat
after. RULE: stop layer-by-layer guessing on this freeze — heartbeat gives ground truth.

**STEP B item #3f — scrubber freeze is a RENDER-LAYER freeze, NOT the clocks (probe 3779691).**
GROUND TRUTH from `audio.heartbeat` (incognito, fresh build, owner repro'd freeze): el.currentTime,
currentClipTime, AND state.currentTime ALL advance in LOCKSTEP (through scrubs=pause-gaps, paragraph
changes=clip resets to 0, rebuilds=timeline reset) — `seeking=0`, `readyState=4`. So every CLOCK is
fine; the knob+time freeze is in the COMPONENT. Stale-build ruled out (incognito). PRIME SUSPECT:
a STUCK `drag` (MiniPlayer state) — a scrubber gesture whose pointerup/commit never fired (e.g. the
`<input disabled={seekDisabled}>` flips disabled mid-gesture, or a touch pointerup is lost), leaving
`drag` non-null. Then the rAF uses `dragRef.current` (frozen) for the knob AND `sliderPos = drag ??
currentTime` freezes the time readout — BOTH pinned at the same value while audio plays; reload (drag
resets) clears it. Matches owner's "frozen knob + frozen real time 0:26, audio fine, reload fixes,
play toggles." PROBE `audio.scrub_render` fires when `clipAdvancing && drawn-p flat` and logs
`dFrames` (0⇒rAF loop died), `drag` (≠- ⇒ stuck gesture), `relHold`, `dur`/`clip`/`state`. LIKELY FIX
(once confirmed): pointer-capture in scrubStart (`setPointerCapture`) + `onPointerCancel`/
`onLostPointerCapture` → commit, so a gesture always cleans up `drag`/`seeking`. REMOVE heartbeat +
scrub_render probes after. PROCESS NOTE: guessed the layer wrong 3× (per-clip mapping, timeupdate,
loading-state) — the heartbeat/probe ground-truth ended it; reach for continuous instrumentation
sooner on a "can't-agree" UI freeze.

**STEP B item #3g — SCRUBBER FREEZE FIXED (commit 5825486). ROOT CAUSE = stuck `drag` from a
post-`pointerup` `change`.** Pinned by `audio.scrub_render`: `dFrames=60` (rAF alive), `clip`/
`state` climbing, but `drag=43.2` NON-NULL and `p` pinned to `drag` (=drag/dur*100). Mechanism: a
`<input type=range>` fires a `change` (→ React onChange → `onDrag` → `setDrag`) on RELEASE, AFTER
`pointerup` (→ `commit` → `setDrag(null)`). So `onDrag` re-set `drag` right after `commit` cleared
it → `drag` stranded non-null forever. Then the rAF draws the knob from `dragRef` (frozen) AND the
time reads `sliderPos = drag ?? currentTime` (frozen) → BOTH pinned while audio advances; reload
(drag→null) is the only clear. (Also stranded `releaseHoldRef`, shadowed by drag in the rAF.) FIX:
`gestureActiveRef` true only between `scrubStart` (pointer-down) and `commit` (release); `onDrag`
early-returns when false, so the trailing release `change` can't re-set `drag`. KEYBOARD caveat
(accepted): arrow-key seek on the invisible range input now no-ops (touch-primary Fold 6; not used).
This is the long-standing "scrubber won't agree with the audio" — it was NEVER the clocks (all
advance: el.currentTime/currentClipTime/state.currentTime), the poll (#3b) + direct-read (#3c) were
correct hardening but not the bug. VERIFY on preview: scrub/tap repeatedly → `audio.scrub_render`
should STOP firing + knob/time track audio. THEN remove the temp diagnostics (heartbeat /
scrub_render / clip_time_stuck + their callbacks/events). PROCESS LESSON: a UI "freeze" while data
advances ⇒ instrument the COMPONENT (drawn value + rAF frame count + the state it reads), not the
engine; would've saved ~4 wrong-layer rounds. CI red on the parent commit was an unrelated
`snippet-refine` streaming flake.

**STEP B fix #8 (commit 0af544e) — subtle HAPTICS.** New guarded seam `src/lib/haptics.ts`
(`haptic(kind)` → `navigator.vibrate`; ANDROID-ONLY — iOS Safari has no vibrate, so no-op there;
the Fold 6 is Android; needs sticky user-activation which a play/seek tap grants; never throws).
Very short pulses, tunable in one PATTERN map (tap 10 / snap 5 / sentence 8 ms). Wired to 3
moments: (a) TAP-TO-SEEK on CONTACT — `scrubStart` (bar pointer-down, so tap≈hold, no
differentiation) + `seekToSentence` when `via==="tap"` (sentence tap; scrub-release `via=scrub`
already buzzed on its pointer-down, no double); (b) SNAP — `onDrag` when the snapped marker index
CHANGES (`i !== lastScrubIdx.current`), a per-marker "bump"; (c) SENTENCE-SWITCH while playing —
`onHighlight` when `source==="estimate" && isPlayingRef.current` (tap/drag overrides already
buzzed). Unit-tested (haptics.test.ts: pulse-per-kind, iOS no-op, swallows a throwing vibrate).
RULE: all haptics go through the seam, never raw `navigator.vibrate`. FOLLOW-UP (bca2b4c): the
SENTENCE haptic fires AUTONOMOUSLY during playback (may be backgrounded/pocketed/locked), so it's
gated via a new `haptic(kind, { requireActive: true })` option = `visibilityState==="visible" &&
document.hasFocus()`. Touch haptics (tap/snap) stay ungated (user is holding the screen). RULE:
any autonomous (non-touch) haptic must pass `requireActive` so we never buzz a pocketed phone.
ON-DEVICE TUNING (a1ef9ee): durations softened to tap 8 / snap 4 / sentence 6 ms; snap SKIPS the
first move of a gesture (`dragCountRef.current > 1`) so a bar click-to-jump doesn't double-buzz
tap+snap; and the knob RELEASE FLICKER was fixed by re-adding a tightly-scoped `releaseHoldRef`
(pin the knob/fill at the seek target until the audio playhead converges <0.4s / 2s safety, then
hand off to the live echo) — fix #6/#7's refactor had removed the old commitHold, which is what
surfaced the ~2-frame pre-seek flicker; the extrapolation cap (fix #5) stays so the overrun
doesn't return.

**STEP B item #3g — FIX VERIFIED + diagnostics stripped (commit 7e39f44).** Owner repro'd on
preview post-fix: `audio.scrub_render` stayed **0** across ~60 taps/scrubs (40 seek.tap + 20
scrub.tap), knob/time tracked audio — the stuck-`drag` fix holds. So removed all the scaffolding
that found it: `audio.heartbeat`/`audio.scrub_render`/`audio.clip_time_stuck` events; the engine
`onHeartbeat`/`onClipTimeStuck` callbacks + their pollTime logic & fields (restored the clean
`if (!el || el.paused || el.ended || el.seeking) return` poll guard); the PlayerProvider
heartbeat/clip-stuck handlers + `liveRef.currentTime`; the MiniPlayer rAF frame-probe interval +
its refs. KEPT (the real hardening): the `gestureActiveRef` stuck-drag fix, the rAF direct-read of
`clipTime()`, the 4Hz fallback poll + `audio.timeupdate_stall`, the wedge watchdog
(`audio.wedge`/`recover`/`intent`), and the core `audio.*`/`scrub.*`/`highlight.*` instrumentation.
Gates green (tsc 0, lint 0, 637 unit, 183 api, build ✓).

**REMAINING (Step B/5):** the rest of the BEHAVIOR is largely already built (#108/#109/#145) — Step B
is to read the new `audio.*`/`scrub.*`/`highlight.*` logs on the preview (Shields down,
`/sentry-logs --env preview --prefix ''`) and iterate any real desync the logs reveal:
tap/drag, scroll-nudge while holding, snap targets, request-to-play on release, no
frozen/desynced player. Scrubber touch is DEVICE/PREVIEW-only (CI's silence fixture has a
known duration immediately + Sentry is disabled in the test build, so trackEvent no-ops —
instrumentation is validated on preview, not e2e). Coordinate with `continue-playback`
(also touches player / request-to-play / SnippetView).
