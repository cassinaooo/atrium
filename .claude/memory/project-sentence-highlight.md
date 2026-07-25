---
name: sentence-highlight
description: "Spoken-sentence highlighting + continuous follow-scroll in the reading view (PR #96): estimated from per-paragraph time because TTS has no word timestamps; spans baked into rendered HTML to survive React re-renders."
metadata: 
  node_type: memory
  type: project
  originSessionId: 4feaf64e-1ed6-4023-bbea-2509f0b480d3
---

**STATUS: PR #109 (`feat/sentence-seek-v2`) MERGED to main 2026-06-19.** All 13 build
+ on-device rounds below are landed. Deliberate FOLLOW-UPS not done (by choice, not
oversight): (1) **re-gate the temporary PII telemetry** — `seek.tap`/`seek.highlight`
currently send the tapped/highlighted sentence TEXT + `hit` flag to Sentry ("ignore
PII for now" to catch the tap-mapping gap); now that that's understood, this should be
consent-gated or reverted to local-`window.__seekLog`-only. (2) **forced alignment**
for the duration heuristic (the residual ~10-15% char-estimate drift) — torchaudio
CTC + MMS_FA on a Cloud Run sidecar → `<hash>.align.json` (research brief in session;
the "other worker" was on this). (3) **split naturally-long (>2min) single
paragraphs** — currently left intact (splitting would break the 1 segment = 1 visual
paragraph = 1 clip model); only revisit if long single paragraphs become a problem.

The snippet reading view highlights the **sentence currently being spoken**
(dimming its paragraph mates) and **smoothly scrolls** to keep it ~1/3 down the
viewport (rAF easing, not a per-paragraph `scrollIntoView` jump). PR #96, branch
`feature/spoken-sentence-highlight`. Builds on [[audio-player]].

**No word timestamps — sentence is ESTIMATED.** The TTS engine returns
audio-only (see [[vertex-tts]] correction): Gemini `generateContent` /
`streamGenerateContent` audio parts carry only PCM, no timing. So the active
sentence is derived from **per-paragraph playback progress**, distributed across
sentences by length weight (`src/lib/sentence-split.ts`: `Intl.Segmenter` +
regex fallback → ranges/weights → `activeSentence(weights, progress)` =
`{index, fraction}`). The user explicitly weighed the alternatives (swap to
Cloud TTS SSML `<mark>` timepoints = loses the Gemini Orion voice + re-validate
the whole iOS AAC/fMP4 pipeline; forced alignment via Cloud STT word-offsets =
new API + IAM/infra) and chose **estimate-only**, no infra change. If true sync
is ever wanted, forced alignment (STT word offsets + Needleman–Wunsch align to
the known transcript, cached as a sidecar) is the path that keeps the voice.

**Key gotcha — don't mutate `dangerouslySetInnerHTML` content.** Injecting the
`<span data-sentence=k>` wrappers by DOM mutation got **clobbered**: React
rewrites the paragraph's innerHTML on an unrelated re-render (e.g. pressing Play)
and the spans vanished. Fix: wrap the HTML *string* client-side
(`src/lib/wrap-sentences.ts` `wrapSentencesHtml`, via the browser `DOMParser` —
NOT the jsdom package, so the no-jsdom-in-src rule is unaffected) and **bake it
into what React renders** (`SnippetView` computes wrapped HTML in a post-mount
effect → state → `dangerouslySetInnerHTML`). Render the *original* HTML on the
first pass so SSR/hydration match, then swap in the wrapped version. The hook
re-applies the highlight classes every rAF frame so they self-heal if React ever
rewrites the node again.

**Pieces:** `src/lib/smooth-follow.ts` (pure anchored-target interpolation +
frame-rate-independent `easeStep`), `src/hooks/useSpokenScroll.ts` (rAF loop:
extrapolates time between ~4Hz `timeupdate`s, toggles highlight, eases scroll;
finds the scroll parent or falls back to window; honors `prefers-reduced-motion`
with discrete instant jumps). CSS in `globals.css` (`.ssh-sentence`,
`[data-active-sentence]`, `.ssh-dim`). Scope: the applied-paragraph reading path
only — the refine streaming preview keeps its paragraph-level amber highlight.

**Tests:** unit (`sentence-split`, `smooth-follow`, `wrap-sentences`), e2e
(`sentence-highlight.spec.ts`). The e2e drives the active sentence
DETERMINISTICALLY by seeking the paused `<audio>` element + dispatching
`timeupdate` (the silence fixture is ~0.5s, so wall-clock timing races past the
first sentence). `expect.poll` the span count because wrapping is post-hydration.

**Follow-up fixes from on-device review (PR #96, 2nd round):**
- **Anchor is 25%** of the viewport (was 33% — felt too low). `ANCHOR_RATIO`.
- **Scroll container is `document.body`** (`overflow-y:auto`, html stays at
  viewport height) — NOT window. `window.scrollY` is always 0; measure
  `document.body.scrollTop`. `makeScroller` walks up for the overflow ancestor.
- **Streamed (cache-miss) clips are length-less**: the engine only calls
  `endOfStream()` after the WHOLE queue is appended, so a playing clip's per-clip
  duration is `NaN` until it (and the next clip's start) is buffered. That froze
  the sentence estimate at 0 and made tap-to-paragraph jump around. Fix:
  `effectiveDuration()` estimates the paragraph's seconds from its char count
  (`CHARS_PER_SEC≈15`) when the real duration is non-finite; real takes over once
  known. Also **cap time extrapolation** past the last `timeupdate`
  (`MAX_EXTRAPOLATION_S=1`) so a streaming stall can't race the estimate to the
  paragraph end and snap back.
- **Respect manual scroll:** a `wheel`/`touchstart`/`touchmove` on window suspends
  auto-follow for `USER_SCROLL_GRACE_MS` (our own scroll fires only `scroll`, which
  we don't listen to → no false positives). Re-baseline `eased` to the live scroll
  position on paragraph change so a tap glides from where you are.
- **Headless caveat:** Chromium in Playwright **won't advance `currentTime` for a
  STREAMED MSE clip** (no audio sink) — `ct` stays 0, `dur` NaN — so streaming
  highlight/scroll can only be verified on-device; the mock (complete `.m4a` file)
  plays fine. See [[ci-audio-test-limits]]. Verify the anchor math via the
  `followTarget` unit test, not integration (the 0.5s fixture never settles).

**Flicker + trailing-space fixes (PR #101, branch `fix/sentence-highlight-flicker`).**
Two bugs in the highlight rendering, both guarded by tests:
- **Flicker — REAL root cause was a React re-render WIPE, not index oscillation.**
  `SnippetView` subscribes to the player's `currentTime` (to feed `useSpokenScroll`),
  so it re-renders ~4Hz on every `timeupdate`. Each re-render **re-commits the
  paragraphs' `dangerouslySetInnerHTML` and RECREATES the sentence spans**, dropping
  the imperatively-applied `data-active-sentence`/`.ssh-dim`; the rAF self-heal
  re-applies a frame later, so against the 0.25s colour transition it pulsed every
  ~250ms (worse the longer the clip). **Proven in isolation:** a parent re-render
  with a *byte-identical* `dangerouslySetInnerHTML` string STILL recreates the inner
  nodes (React 19: new node, imperative attr lost). Fix: **memoize the reading
  paragraph list** (`useMemo` in `SnippetView`) on only what changes its markup
  (`segments`, `wrapped` HTML, paragraph-level `activeSegment`) — NOT
  `currentTime`/`duration`/`isPlaying`. Stable element refs → React bails out → the
  imperative highlight survives. Also memoize `tracks` and route the per-paragraph
  `onClick` through a **stable ref** so the memo isn't invalidated each frame.
  **Lesson:** the feature's "spans baked into HTML survive re-renders" only keeps the
  *structural* spans; the imperative *highlight state* is still wiped unless the
  subtree is memoized. The rAF re-apply masks it as a fast blink — don't rely on it.
- **Outline-vs-fill appearance** (the *look* of the wipe before this round): the
  active style split `background-color` (in the 0.25s `transition`) + a `box-shadow`
  ring (NOT transitioned → instant), so mid-wipe you saw the ring before the fill.
  Fix: **dropped the box-shadow ring**; the fill pads past glyphs via
  `padding:0 .08em; margin:0 -.08em; box-decoration-break:clone` so the only animated
  props are colour/opacity → one atomic filled state.
- **DEAD END — `dampIndex` hysteresis.** First attempt added a monotonic-within-
  paragraph index clamp on the theory that a non-monotonic time estimate bounced the
  index `k↔k+1`. WRONG: the reported paragraphs were single-sentence (index always 0),
  and during real-time playback the estimate is effectively monotonic anyway. It gave
  zero benefit and **broke a one-sentence backward seek** (held the old sentence).
  Removed. Don't re-add.
- **Trailing-space bleed.** `Intl.Segmenter` (and the regex fallback's `\s*`) folds
  inter-sentence whitespace INTO each sentence's range, so the `<span data-sentence>`
  included the trailing space and the amber tint bled across the gap. Fix in
  `wrap-sentences.ts`: peel the range's OUTER whitespace (leading + trailing) into
  bare text nodes around the span — tint ends at the last visible glyph; no char loss;
  weights unchanged (already `.trim()`ed). **Rule:** the highlighted `data-sentence`
  span must never carry leading/trailing whitespace.
- Tests: whitespace-exclusion (unit); e2e asserts the active span computes a FILLED
  amber background with `box-shadow:none`, no outer whitespace, AND **survives several
  `timeupdate` re-renders** (stamp a non-React marker on the active span, drive
  timeupdates, assert it persists → catches the wipe regression).

**Sentence-level SEEK + two-way text↔seeker sync (PR #108, branch `redesign/atrium-v2`).**
The reading text is now a seek surface in sync with the player (and vice-versa),
built on the same estimate (no new TTS infra):
- **Stream-end corruption fix (the headline bug).** Finishing a long paragraph
  wedged the seeker + highlighted the wrong sentence. Root cause: when the last
  clip stops streaming, `el.duration` flips Infinity→real, and `clipDuration(k)`'s
  last-clip branch had fallen back to a chars estimate, so the per-clip duration
  jumped and `TIME` carried a non-finite/oversized value. Two-part fix:
  `audio-engine.ts clipDuration` last clip now uses the **real `bufferedEnd(sb)`**
  while streaming (grows toward the final length, seamless when `el.duration`
  lands); and `player-queue.ts` `TIME` **sanitizes** — keep the last finite
  `duration` when the reading is non-finite, and **clamp `currentTime` into
  [0, duration]**. Unit-tested in `player-queue.test.ts`.
- **`sentence-split.ts`** gained `sentenceStartFractions(weights)` (per-sentence
  start fraction, the inverse of `activeSentence`) + `sentenceStartFraction(w, i)`.
  Drives both click-to-seek (sentence start time = frac × clip duration) and the
  scrubber's snap points. Unit-tested.
- **Click a sentence → seek there.** `SnippetView` resolves the tapped
  `[data-sentence]` (gap/sentence-0 tap = paragraph start, plays instantly — keeps
  old tap-to-play). Same clip + buffered → instant `seek`. Another paragraph or
  not-yet-rendered → a **single-slot pending seek** `{seg, sentence, frac}` (a new
  tap replaces it): pin the highlight via a new `useSpokenScroll` **`override`**
  prop, show a "rendering" state, `pause`, switch/synthesize the clip, then a
  reseek effect (gated on `currentTrack`==target seg + finite duration +
  `buffered >= target`) seeks + resumes and clears the override.
- **Player context** (`PlayerProvider`) gained `play`/`pause` and two display
  fields the reading view pushes via `setSeekUi`: `seekSnaps` (current clip's
  sentence-start times, ascending) and `rendering`. `MiniPlayer` **snaps** the
  drag to the nearest snap (seeker moves in sentence chunks) and is a
  play-from-here control; while `rendering` it hides the bronze knob + fill and
  **waves the bars dark-grey↔black** (`.scrub-rendering::after`, masked to the bar
  pattern) and disables seeking. A brief `.toast` ("just a moment. rendering …").
- **Follow-scroll safety clamp:** `useSpokenScroll` clamps `eased` so the spoken
  sentence's start is never off-screen (`TOP_MARGIN_PX`/`BOTTOM_MARGIN_PX`).
- **Device-only caveat (same as the highlight):** the cross-paragraph/cold-stream
  render path (pending seek, waving bars, reseek-when-buffered) can't be
  reproduced in CI — the silence fixture has a known duration immediately, no
  streaming phase. CI covers the pure helpers + same-clip click-to-seek
  (`sentence-seek.spec.ts`). Verify the rendering state on the preview build.

**On-device round 2 (same PR #108) — fade, live sync, and the SILENT seek
deadlocks.** The first cut had two bugs that threw nothing (so Sentry never saw
them — only an unrelated `READER-APP-9` PATCH issue was open):
- **Forward seek into an unbuffered / back-pressured region DEADLOCKS.** The
  gapless append pump is re-driven only by `timeupdate` (which stops when the
  element stalls with no data) and `updateend` (which doesn't fire when a pending
  chunk is held under `bufferedAhead > MAX_BUFFER_AHEAD` back-pressure). Seek past
  the buffer and nothing un-sticks it → a frozen scrubber AND a sentence-seek that
  never resumes. Fix: **`engine.seek()` now re-drives `pump()` + `warmAhead()`**
  toward the new playhead. This is the root cause of BOTH "seeker freezes after a
  seek" and "mid-paragraph sentence never plays."
- **A dep-driven resolver never fires for an already-buffered clip.** The reseek
  effect keyed on `state.buffered`/`duration` changes — but a fully-buffered clip
  emits no more `progress` events, so the deps never change and it never resolves
  (the "renders + highlights but never plays"). Fix: the resolver is now a
  **120ms polling loop** (started while a seek is pending, reads a `stateRef`),
  resolving only when the target clip is **fully buffered** (`buffered+0.2 >=
  duration` → its duration, hence the sentence start time, is FINAL — not a
  mid-stream `bufferedEnd` estimate that would seek to the wrong spot), with a
  **12s watchdog** that force-resolves + `captureError("sentence_seek.timeout")`.
  It no longer hard-pauses (pausing stopped the buffering it was waiting on).
- **Fade, not stop:** `engine.fade(to, ms)` ramps `el.volume` (rAF, guarded for
  no-rAF test/SSR envs; volume reset to 1 on every new `loadGapless`/`load`). A
  render fades out 500ms / back in 350ms instead of a hard cut.
- **Live seeker→text sync:** dragging the scrubber publishes `previewSentence`
  (the snapped sentence index) via `setSeekUi`; the reading view shows it as a
  drag-preview override and the override scroll now **eases fast**
  (`OVERRIDE_TAU_MS=90`) instead of an instant jump. Release seeks + plays there.
- **Instrument the silent path:** `sentence_seek.tap` / `sentence_seek.resolved`
  breadcrumbs (with seg/sentence/frac/buffered/duration/elapsed) + the watchdog
  capture — so the next preview run is legible. New UI test: drag-preview
  highlights the dragged sentence decoupled from the playhead. **Gotcha when
  testing a React range input:** set `.value` via the prototype's native setter
  then dispatch `input` — and pick a value that actually differs from the tracked
  one after `step` rounding (a sub-`step` change is a no-op → onChange never fires).

**On-device round 3 (same PR #108) — wrong-target + top-bar.**
- **A streaming clip's per-clip duration is NOT final — `buffered >= duration` is
  a TRAP.** `clipDuration` returns `bufferedEnd - clipStart` for the last/streaming
  clip (it grows toward the real length), so `buffered >= duration` is trivially
  true the whole time it streams. The resolver used that as "ready" → computed
  `target = frac * (tiny growing duration) ≈ 0` → **tapping sentence 2 of a far
  paragraph played from sentence 1/0.** Fix: resolve only once the duration has
  **STOPPED GROWING** for `durStableMs` (400ms) AND is fully buffered. Extracted to
  pure **`src/lib/sentence-seek.ts` `evalSeekResolve`** (carries `{lastDur,
  stableAt}` across poll ticks) — unit-tested incl. the play-from-sentence-0
  regression. RULE: never treat per-clip `duration` as final until it's steady.
- **Scroll cap must subtract the sticky top bar.** `.masthead` is `position:
  sticky` INSIDE the reading scroll container, so it overlays the top of the
  scroll area; a sentence clamped ~8px from the top sat BEHIND it. `useSpokenScroll`
  now measures `.masthead`'s height (`scroller.topInset()` → `mastheadInset`,
  reads `getBoundingClientRect().bottom`) and keeps the spoken line below it —
  threaded through one `anchorOffset(scroller)` used by the safety clamp, the
  normal/reduced anchors, AND the tap/drag override target.

**On-device round 4 (same PR #108) — the UI↔audio desync (pointer frozen, time
stuck at 0, highlight out of sync, while the audio played fine).**
- **THE root cause: `clipDuration` returned `NaN` for a NON-LAST clip whose next
  boundary wasn't appended yet.** That's exactly the streaming frontier a
  far-paragraph seek creates when it REBUILDS the queue (`setQueue(tracks, far)`):
  the target becomes a non-last clip with `clipStarts=[0]` until its successor
  appends — which only happens after the whole paragraph streams (seconds of cold
  synthesis). NaN → `state.duration` stuck at 0 → MiniPlayer pointer frozen at 0%
  (`p = dur>0?…:0`), per-clip time mapping broken, the sentence-seek resolver
  never got a finite duration, AND `seekSnaps` collapsed to `0` so the scrubber
  "snapped back to the first sentence." Fix: in `clipDuration`, a clip without a
  known next boundary falls back to `el.duration` (if endOfStream landed) else the
  LIVE `bufferedEnd` — **never NaN while there's buffered audio**. Regression test
  in `audio-engine-gapless.test.ts` (hang clip b's fetch → assert finite duration).
  RULE: per-clip duration must never be NaN/0 mid-stream or the whole UI desyncs.
- **Report time on `seeking`/`seeked`/`waiting`/`playing`, not just `timeupdate`.**
  A seek into UNBUFFERED audio stalls, and `timeupdate` doesn't fire while stalled,
  so the scrubber/highlight froze at the OLD position even though the seek landed.
  Now `onTime` fires on those transitions → the UI jumps to the seeked spot
  immediately.
- **Render PAUSES, doesn't play-from-start.** The deferred sentence-seek used to
  keep playing (faded) so the buffer filled — but you HEARD the paragraph play
  from its start before it seeked to the tapped sentence. It now fades out + PAUSES;
  buffering continues while paused (the clip's stream feeds the SourceBuffer via
  `streamClip`/`updateend` regardless of play state — only the long-queue
  back-pressure path needs `timeupdate`), and the resolver seeks + resumes (fade
  in) once the duration is final. Validated with an instrumented trace (delayed
  TTS route → streaming/rebuild path): render is silent+paused with the tapped
  sentence pinned, then seeks to it; pointer moves with a finite duration.

**SENTENCE-SEEK v2 — clean rebuild off `839a38d` (branch `feat/sentence-seek-v2`,
2026-06-17).** PR #108's seek work (commits `fbaf949`→`5d5f255`) was treated as
GUIDANCE, not kept; rebuilt test-first as a stack of small PRs. The headline root
cause from the prior rounds — "seek lands near the paragraph start" — is fixed at
the SOURCE this time: a **trustworthy clip length**, not the engine's
buffering-progress guess.
- **PR1 (#109, branch `feat/sentence-seek-v2`) — trustworthy length + waveform
  proof.** `src/lib/fmp4-duration.ts` `fmp4DurationSeconds(buf)` parses the fMP4
  box tree and sums `sample_count` across every `trun` (1 AAC access unit = 1024
  PCM samples / 24kHz) → EXACT seconds; pure, server-safe, no-jsdom. `tts-http.ts`
  ships it as the **`X-Audio-Duration`** header on every COMPLETE buffer (cache
  hit + buffered synth); `audio-engine.ts` reads it per clip into `clipDur[]` and
  `clipDuration()` trusts it first (and now NEVER returns NaN while there's
  buffered audio — falls back to el.duration / live bufferedEnd). Cold streamed
  misses have no upfront length → fall back to the estimate (warmAhead pre-caches
  seek targets so they become cache hits). **Ground-truth accuracy tool:**
  `scripts/audio-boundaries.mjs` decodes a real clip in Chromium's
  `OfflineAudioContext` and finds inter-sentence pauses by RMS — so a seek target
  is checked against where the audio ACTUALLY pauses, NOT an ASR model or char
  estimate (both drift ~15%). Unit cross-check: `fmp4DurationSeconds(silence.m4a)`
  == its decoded 0.51s. RULE: per-clip duration must be the exact server value
  (or, mid-cold-stream, never NaN); a buffering-progress guess collapses seeks.
- **PR2 (#110, branch `feat/sentence-seek-2-tap`, stacked on #109) — tap-to-seek.**
  `sentence-split.ts` gained `sentenceStartFractions`/`sentenceStartFraction` (the
  inverse of `activeSentence`); `sentence-seek.ts` `seekTargetSeconds(weights,
  index, clipDuration)` = clamped frac × duration, **returns null on an unusable
  duration so callers DEFER instead of jumping to 0**. `SnippetView`: same
  paragraph + playing + duration known → seek now; else a **single-slot pending
  seek (newest-tap-wins)** + track switch, landed by a deferred effect once the
  target track is current and its duration is usable. Gap/sentence-0 tap →
  paragraph start (keeps tap-a-paragraph-to-play). e2e `sentence-seek.spec.ts`:
  same-paragraph tap lands in `[start_k, start_{k+1})` and NOT near 0;
  cross-paragraph tap switches + lands on the tapped sentence (taps the LAST
  sentence so the landing observation is stable; same-paragraph PAUSES the element
  so the seeked position is frozen — both de-flake the 0.51s fixture's tiny
  windows).
- **PR3 — not-ready "rendering" flow.** `useSpokenScroll` gained an `override`
  prop (pin the highlight to the tapped sentence AT ONCE, even before its track is
  current; fast `OVERRIDE_TAU_MS` glide) + subtracts the sticky `.masthead` from
  the anchor so the line never hides behind the top bar. `audio-engine.ts`:
  `fade(to,ms)` (rAF volume ramp, reset to 1 on every loadGapless/load); `seek()`
  now RE-DRIVES `pump()`+`warmAhead()` (forward seek into unbuffered/back-pressured
  audio deadlocked — pump is re-driven only by timeupdate (stops when stalled) +
  updateend (doesn't fire under back-pressure)); reports time on
  seeking/seeked/waiting (not just timeupdate) so the scrubber doesn't freeze on a
  stall. `SnippetView`: NOT-READY tap → pin override + `fade(0,500)` + PAUSE +
  switch track; a 120ms POLL resolver lands the seek only when `evalSeekResolve`
  says the per-clip duration is FINAL (stopped growing for durStableMs AND fully
  buffered — a streaming clip's duration grows, so resolving early seeks to ≈0);
  12s watchdog → captureError. Single pending slot = newest-tap-wins. A "just a
  moment… rendering" toast. e2e forces the path with a DELAYED seg-1 route.
- **PR4 — two-way scrubber↔text.** New player seam `seekUi {snaps, previewSentence}`
  + `setSeekUi` (partial-merge). Reading view publishes the current clip's
  sentence-start times (`sentenceSnapSeconds`); MiniPlayer snaps the drag to the
  nearest (`nearestSnap`/`nearestSnapIndex`) — chapter-stops — and publishes the
  snapped index; reading view shows it as a drag-preview `override` (decoupled
  from the playhead). Release = seek + play.
- **PR5 — telemetry.** `trackEvent("seek.tap"|"seek.resolved"|"seek.timeout")` →
  Sentry Structured Logs with a packed `info` STRING (the MCP reads string attrs
  only) + numeric attrs; sentence TEXT kept OUT. `src/lib/seek-debug.ts`
  `logSeek()` = 100-entry `window.__seekLog` ring buffer WITH the text + the `clip`
  hash (= `segments[seg].audioVersion` = the Supabase Storage object key). See
  [[sentry-triage]].
- **Post-merge on-device round (2026-06-17) — the COLD-STREAM partial-duration bug
  + scrubber telemetry.** Surfaced via the queryable seek logs + `seek-explain.mjs`:
  a user tapped the LAST sentence of a paragraph but playback landed on a MIDDLE
  one. Root cause: a cold cross-paragraph seek (no `X-Audio-Duration` — that header
  only rides COMPLETE buffers, i.e. cache hits / buffered synth, NOT streamed
  misses) resolved with `dur=24s` for a clip that's really `53s`. `clipDuration`
  fell back to the live `bufferedEnd`, which PLATEAUED mid-stream, and
  `evalSeekResolve`'s "buffered ≥ duration" is trivially true when both ARE the
  same bufferedEnd. Fix: the engine's `onTime` now reports **`durationFinal`** (true
  only when the length came from the header / a known next-clip boundary /
  `el.duration` after endOfStream — NOT the bufferedEnd fallback); `isClipDurationFinal()`.
  Threaded through `player-queue` (`PlayerState.durationFinal`, set by `TIME`, reset
  by `startTrack`). The SnippetView resolver: with a final length → land exact once
  buffered; WITHOUT one (cold stream) → after a 1.5s settle, land on the
  **char-estimate of the FULL clip** (`effectiveDuration(NaN, weights)` = chars/15),
  NOT the partial bufferedEnd — right neighbourhood now (±~15%) beats wildly-early
  or a long wait. RULE: a deferred seek must gate on `durationFinal`; never compute
  a target from a still-growing bufferedEnd. DEAD END: warm-the-target-on-tap — the
  gapless rebuild already fetches the target clip, so a parallel warm just
  double-synthesizes it. **Scrubber telemetry** added: `trackEvent("seek.scrub",
  {phase:touch|drag|release})` + on-device `scrub-touch/drag/commit` records with
  the sentence under the seeker (drag logs only on a snapped-index CHANGE). The
  clicked-sentence start `frac` is now on every tap log too.
- **Ground-truth debug tooling on this branch:** `scripts/audio-boundaries.mjs`
  (waveform RMS pauses — deterministic, trustworthy timing) and
  `scripts/seek-explain.mjs` (consumes a `window.__seekLog` dump → pulls each clip
  by hash from Supabase Storage → Gemini-transcribes → prints "you clicked X, we
  played Y at T after S"). CAVEAT: Gemini ASR sentence *timestamps* wobble
  run-to-run and it re-segments — trust the TEXT it returns but cross-check timing
  against `audio-boundaries.mjs`. The known residual after the durationFinal fix is
  the **char-weight estimator drift** (~10-15%): research says the cheap win is a
  syllable+pause-budget weighting (~5-8%), the real fix is forced alignment
  (torchaudio CTC + MMS_FA on a Cloud Run sidecar → a content-addressed
  `<hash>.align.json` next to the audio). See the research brief in the session.
- **Post-merge round 2 (2026-06-17) — the WATCHDOG-clamp + "log where it ACTUALLY
  landed".** On-device: tapped the last sentence of a long COLD clip, audio played
  from the START, highlight rewound. Telemetry caught it: `seek.timeout cache=cold
  target=99.1 dur=110 buf=35 est=1` — the buffered-gate refused to seek to 99.1s
  with 35s buffered, but the flat **12s watchdog force-seeked to 99.1s anyway** →
  unbuffered MSE seek **clamps to ~0** → from the start; the override highlight
  (pinned at the tapped sentence) then rewinds to follow actual playback. Two RULES
  this established: (1) **never seek past the buffered region** — `land()` caps the
  seek to `buffered-0.3` and flags `capped=1`; (2) **a flat watchdog is wrong for a
  far target in a long cold clip** — reaching Ns needs ~N/3.5s of streaming, far
  more than 12s. Replaced it with a **stall detector**: keep the honest "rendering"
  state while the buffer is GROWING toward the target; only give up on a genuine
  wedge (no progress 8s) or a 60s ceiling → a cold far seek lands EXACTLY once
  buffered, instead of bailing+clamping. **Instrumentation rule:** log where the
  seek ACTUALLY landed, not just the intended target — `engine.currentClipTime()` →
  player `clipTime()`; the resolver logs `actual=` (read 250ms post-seek) so a
  clamp/cap is explicit (`target=99 actual=0`), never inferred. Telemetry now also
  carries `cache=hit|cold` (engine reports `cached` = X-Audio-Duration present).
  RULE: a cold cross-paragraph far seek is inherently slow (must stream up to the
  target); only **pre-warming** the clip removes the wait — warm-on-tap does NOT
  (the gapless rebuild already fetches the target). On-device OS timestamps can't
  help: a pure PWA can't get per-word timestamps on Android+iOS (see the research
  brief — Web Speech API has no timing, native APIs unreachable, WASM impractical,
  Web Audio gives pauses not words). The path is server-side forced alignment
  (torchaudio CTC + MMS_FA on a Cloud Run sidecar) + pre-warming.
- **Post-merge round 3 (2026-06-17) — the pre-seek audio BLIP.** A resolved
  cross-paragraph seek landed on the right sentence but played a brief blip of
  UNRELATED audio first. Root cause: the cross-paragraph rebuild
  (`setQueue`→`loadGapless`) RESETS `el.volume = 1`, undoing the render's fade-out —
  so the resolver's `seek(); resumePlayback()` resumed at full volume from the
  PRE-SEEK position (the freshly-streamed clip start) for the instant before the
  seek to target applied. Fix: mute THROUGH the seek, fade in only once the
  playhead has LANDED — `engine.fadeInAfterSeek(to, ms, onLanded?)` fades on the
  next `'seeked'` (300ms fallback for a seek-to-current-position) and reports the
  actual landed time. resolver: `fade(0,0)` → seek → resume → `fadeInAfterSeek`.
  RULE: after a gapless rebuild, never resume audio before the seek lands — the
  rebuild un-mutes, so resume leaks the pre-seek position. Also fixed a telemetry
  fragility: the `seek.resolved` log had moved into a 250ms `setTimeout` that a
  follow-up tap/unmount could cancel (lost log) — it now fires IMMEDIATELY; `actual`
  is captured best-effort from the seeked callback into `window.__seekLog`.
- **Post-merge round 4 (2026-06-18) — "played from start for ~70s" = TWO bugs the
  telemetry pinned** (`seek.timeout seg=43 s=10 cache=hit target=115.6 dur=127
  buf=112 elapsed=70406ms capped=1`): (1) **the render `pause()` was CLOBBERED** —
  a cross-paragraph tap dispatched `pause()` then `goTo`/`playQueue`, but
  `GO_TO`/`SET_QUEUE` run `startTrack` which forces `isPlaying:true`, so the rebuilt
  clip played from 0 through the whole render. FIX: switch tracks FIRST, `pause()`
  LAST (last dispatch wins). RULE: when a render needs to stay paused, pause AFTER
  any GO_TO/SET_QUEUE, never before. (2) **forward-buffer back-pressure
  (`MAX_BUFFER_AHEAD=90s`) capped the buffer below a far target** — with the
  playhead parked at ~0, `buf` could never reach a 115s target, even on a CACHE HIT
  (bytes already available) → the resolver waited out the 60s ceiling. FIX:
  `engine.setBufferGoal(seconds)` — the pump appends past the 90s cap until
  `bufferedEnd >= goal`; the resolver sets it to `target+1` while pending, clears it
  on land/cancel (back-pressure's memory-safety intent is preserved otherwise).
  RULE: a far (>90s) seek must raise the buffer goal or it strands. Also simplified
  the resolver: `durationFinal` already means "length trustworthy", so land on
  `(durationFinal || 1.5s settle) && buffered>=target` — **`evalSeekResolve` is no
  longer wired** (its fully-buffered/stable-duration check also blocked landing once
  the goal stopped short of full buffering); the pure fn + its unit tests remain.
- **Post-merge round 5 (2026-06-18) — SPOKEN-length weighting + leading-number
  fold.** Two bugs from the logs: (1) a late-sentence tap landed mid-clip
  (`seg=7 s=6 est=1 target=49.3 dur=54 buf=105` — the char-count duration estimate
  was ~half the real ≥105s length, so frac 0.913 × 54 ≈ the MIDDLE). Root: weights
  were raw trimmed char length, which under-counts number/date-heavy ("1962" →
  "nineteen sixty-two") and pause-heavy prose. FIX: `spokenWeight(text)` in
  sentence-split.ts approximates spoken length in the SAME chars/sec unit
  (`effectiveDuration` divides by CHARS_PER_SEC=15): +4 per digit, + a pause budget
  per `, ; : . ! ?` and em/en dash. Wired into `sentenceWeights` AND wrap-sentences
  (initial push + `readWeights` re-derive — the re-derive now accumulates per-index
  TEXT then weights it). So the duration estimate, per-sentence fractions, and the
  highlight all track speech. RULE: weight by spoken length, never raw chars — the
  estimate feeds seek targets and a 2× error puts late sentences mid-clip. (Still a
  heuristic; exact = forced alignment.) (2) A leading section-number ("32.", "10)")
  was its own sentence 0 → first real sentence at index 1 / frac ~0. FIX:
  `sentenceRanges` folds a leading bare-number label (`/^\d+[.)]?$/`) into the
  following sentence (mirrors the whitespace-merge). Both unit-tested.
- **Post-merge round 6 (2026-06-18) — system-state feedback + auto-scroll rewrite.**
  PLAYER LOADING STATE (`MiniPlayer`): driven by `loading = !!track &&
  (!state.durationFinal || seekUi.rendering)` — until the clip's length is final
  (or a seek is being prepared): the seek bars run a 30%-wide grey→black breathing
  sweep (`.scrub-loading::after`, 2s, masked to the bar pattern), the knob+fill are
  hidden + the `<input>` disabled, the play button is a spinner (`.mini-spinner`) +
  disabled, and the status reads `cached ? "fetching" : "rendering"` (cache hit =
  downloading the stored clip; cold = TTS synthesis). New `seekUi.rendering` flag
  (SnippetView sets it while pendingSeek). When STABLE: seeker re-enables, played
  bars dark-grey / unplayed light-grey / **sentence-start markers solid black**
  (`.scrub-marker` at each `seekUi.snaps` %). RULE: don't show a draggable
  knob/enabled seeker until `durationFinal` — the position isn't real yet.
  AUTO-SCROLL REWRITE (`useSpokenScroll`): the old continuous "keep the spoken line
  at 25%" re-anchored every frame → flicker + fought the user + locked scrolling.
  NEW: on a highlighted-sentence CHANGE, nudge it to the TOP (below the masthead)
  ONCE then STOP; ANY user pointer/scroll/key action (wheel/touch/pointerdown/
  keydown) releases auto-scroll + cancels the in-flight nudge, re-engaging only
  after `USER_IDLE_MS=2000`; every nudge starts from `scroller.get()` (current pos)
  so engaging never teleports. `anchorOffset` is now `topInset + 8` (top), not
  `viewport*0.25`. DEAD END (removed, don't reintroduce): the continuous 25%-anchor
  follow + the per-frame `followTarget` glide. Override (tap/drag-preview) now just
  pins the highlight and rides the same nudge rule (so a drag-preview highlights
  live but only scrolls 2s after release — acceptable, the e2e asserts the
  highlight not the scroll).
- **Post-merge round 7 (2026-06-18) — RESPECT-THE-CLICK + marker grid-align +
  contrast + highlight log.** Three on-device polish items (the 4th — a sentence
  played briefly then jumped to the next paragraph on a cache MISS — was diagnosed
  as the char-weight duration mismatch and DEFERRED at the user's request; they're
  fixing the estimator with another worker). (1) **Respect the click**: after a
  seek LANDS the override cleared instantly and the time-estimate took over — if the
  landed timestamp read a touch BEHIND the tapped sentence (heuristic drift) it lit
  the PREVIOUS sentence for a beat then walked forward, reading as "the tap was
  ignored." FIX: `postSeekHold {seg,sentence}` in `SnippetView` set on BOTH the
  immediate-seek path and the resolver `land()` (skipped when `capped` — a far seek
  that landed short genuinely starts earlier). It's folded into `seekOverride` at
  LOWER priority than pendingSeek + the scrubber drag-preview. RELEASE is DERIVED
  (no setState-in-effect — the eslint `react-hooks/set-state-in-effect` rule rejects
  sync setState in an effect body): `holdActive` recomputes the estimate each render
  and stops applying the hold the instant `activeSentence(...).index >= held` (so the
  estimate continues forward, no backward jump); a 4s `setTimeout` effect drops the
  stale state as a safety net. RULE: pin the user's tapped sentence until the
  estimate catches up — papers over estimator drift visually without "fixing" it.
  (2) **Markers on the 8px bar grid**: `MiniPlayer` measures the `.scrub` track
  width (ResizeObserver → `scrubW`) and rounds each marker's x to
  `Math.round(frac*scrubW/8)*8` px so it sits ON a tick, not floating between (falls
  back to `frac*100%` before measured). The marker e2e only COUNTS `.scrub-marker`
  (≥4), doesn't assert `left`, so px is safe. (3) **Bar contrast**: three CSS tone
  vars in globals.css — `--bar-ahead: rgba(38,34,25,.16)`, `--bar-behind:
  rgba(38,34,25,.34)`, `--bar-mark: var(--ink)` — repointed `.scrub`/`.scrub-fill`/
  `.scrub-marker`/`.scrub-loading::after`; both greys subtler, black markers
  distinct (Gemini-verified the crop). (4) **Highlight instrumentation**:
  `useSpokenScroll` gained an `onHighlight({segment,index,source})` callback fired
  on highlight CHANGE; `source` = `override` (tap/drag/hold pin) | `estimate`
  (time-driven). SnippetView wires it to a new `trackEvent("seek.highlight",
  {info: "… src=…"})` (Sentry Structured Log) + a `kind:"highlight"` `window.__seekLog`
  record — so a "previous-sentence-lit-up" is visible after the fact, distinct from
  what the user clicked. All 7 seek/highlight e2e + unit green; tsc+lint clean.
- **Post-merge round 8 (2026-06-18) — chunk floor + paragraph-75 stable-denominator
  + the cold-clip buffering WEDGE.** Three fixes, diagnosed from the queryable
  `seek.*` logs (the encyclical session: long paragraphs, `dur` 58–131s, ~12–15s
  sentences). (1) **CHUNK FLOOR.** A too-short sentence is a tiny seek target that
  drift overshoots + a highlight that flashes by. New `chunkRanges(text)` =
  `mergeShortChunks(text, sentenceRanges(text))`: merges any sentence below a ~10s
  estimated-speech floor (`MIN_CHUNK_WEIGHT = 10×CHARS_PER_SEC = 150`) into a
  neighbour — FORWARD-greedy (short absorbs following until ≥floor), trailing short
  remainder merged BACKWARD. Floor chosen from the user's corpus (encyclical
  sentences ~12–15s, measured from tapped `frac`×`dur` in the logs; 6s never fires,
  10s only pulls up genuinely-short ones). **Architecture decision:** kept
  `sentenceRanges` the RAW splitter (its unit tests + the leading-number/whitespace
  folds intact) and applied the merge at the ONE reading-view seam —
  `wrap-sentences` now calls `chunkRanges`, NOT `sentenceRanges`. Everything
  downstream (weights, `data-sentence` spans, snaps, seek targets) derives from
  wrap-sentences' weights, so they all see the same chunks with no fan-out.
  `sentenceWeights` is unused outside the module (don't wire seek to it). MiniPlayer
  suppresses markers when `snaps.length < 2` (single-chunk paragraph = no internal
  boundaries). GOTCHA: this changes sentence COUNTS — every e2e/unit fixture with
  short multi-sentence prose now collapses to 1 chunk; the wrap-sentences +
  sentence-seek + sentence-highlight fixtures were switched to LONG sentences (each
  >floor) to keep per-sentence mechanics exercised, and the e2e weight proxy was
  fixed to mirror `spokenWeight` (it was stale raw char length since round 5).
  (2) **Paragraph-75 highlight WALKS BACKWARD on a cold clip.** Logs: tapped seg=74
  s=1, then `seek.highlight src=estimate` ticked s=3→2→1→2 with `dur=18→28→35→46`.
  Root: a COLD clip's per-clip duration isn't final — it's a live `bufferedEnd` that
  GROWS as it streams; the highlight estimate is `currentTime ÷ duration`, so a
  growing denominator with a near-static post-seek playhead slides the estimated
  sentence BACKWARD. **Even a perfect heuristic does this** — it's a duration-
  STABILITY bug, not heuristic accuracy. Fix: thread `durationFinal` into
  `useSpokenScroll`; while false, feed `effectiveDuration(NaN, weights)` (the stable
  char estimate the resolver already lands against) instead of the growing
  bufferedEnd → monotonic highlight. Also tightened `postSeekHold` (respect-the-
  click): while not final, release the pin only on an EXACT sentence match, never an
  overshoot (the prior `>=` released on the s=3 overshoot, defeating the hold). RULE:
  never divide currentTime by a non-final (still-growing) per-clip duration.
  (3) **Cold far seek that NEVER buffers** (seg=45: `cache=hit dur=104 buf=0`, two
  60s `seek.timeout`s, ~10 frantic re-taps). A deferred seek PAUSES the element, but
  the gapless append pump is re-driven ONLY by `timeupdate` (dead while paused) +
  `updateend` (only during an active append) — so once back-pressure stops appending
  (or a rebuild's source wedges), nothing restarts it and the target never buffers.
  Three-part fix: (a) **engine keep-alive TIMER** — while a `bufferGoal>0` is set,
  `setInterval(250ms)` pumps regardless of play state until `bufferedEnd>=goal` /
  stream done / stalled (cleared on goal=0/teardown/destroy); (b) **recovery
  rebuild** — `PlayerProvider.rebuildCurrent()` (re-issues `setQueue` at the current
  index for a fresh MediaSource); the SnippetView resolver calls it ONCE if buffered
  hasn't grown past ~1s for 4s (a wedged/aborted source the timer can't revive);
  (c) hard give-up ceiling 60s→30s. DEVICE-ONLY: the no-event deadlock can't be
  reproduced in the fake-MSE unit harness (its `appendBuffer` always fires
  `updateend` on a microtask, so the append chain self-sustains there) — validated
  by reasoning + the existing gapless contract tests (no regression) + on-device.
- **Post-merge round 9 (2026-06-18) — scrubber = hold-to-scrub + the tap-mapping
  gap.** (a) **Tap-mapping gap (the paragraph-32 "tapped a sentence, played from
  the first" bug):** `sentenceOf`'s `closest("[data-sentence]")` found NO span under
  the tap and silently fell back to index 0 (paragraph start). Diagnosed by adding
  the tapped/highlighted `text` + a `hit` flag (1=span found, 0=fell back) to the
  `seek.tap`/`seek.highlight` Sentry events (TEMP, PII — text normally stays in
  `window.__seekLog`; re-gate behind consent later). RULE for confirming "wrong
  sentence" bugs: log `hit` + the actual tapped text; `s=0 frac=0.000` alone can't
  distinguish a real chunk-0 tap from a wrapping/gap miss. (b) **Scrubber rework:**
  the seek bar is now hold-to-scrub. On DRAG: fade-out + pause + `seekUi.seeking=true`;
  `useSpokenScroll` gains a `seeking` mode that FAST-FOLLOWS the previewed sentence
  (highlight+scroll, `SEEK_TAU_MS=100`) and BYPASSES the round-6 user-idle scroll
  suspension (a scrubber drag is navigation, not a content scroll — but its touchmoves
  fire the same `onUserAction`, so the bypass is required). On RELEASE: play the
  previewed sentence EXACTLY as a tap — extracted SnippetView's tap into
  `seekToSentence(seg, sentence, {via, resume})` and call it from the MiniPlayer via a
  new ref-backed `scrubCommit` seam (`registerScrubCommit` in PlayerProvider — no
  render churn); `resume:true` makes the immediate path fade back in + resumePlayback
  (a tap is already playing, a scrub was paused). So release inherits postSeekHold +
  fadeInAfterSeek + the deferred resolver. (c) **Knob SNAP-BACK fix** ("flicks to the
  right place then snaps back a tick later"): after release, HOLD the knob at the seek
  target (`commitHoldRef`, 5s safety) until the live playhead converges — else the rAF
  loop draws it at the stale pre-seek `currentTime` for a tick. postSeekHold does the
  same for the text highlight. RULE: a user seek gesture's target takes precedence over
  the customary playing-position UI updates until they converge. (d) **Batched scrub
  telemetry:** `seek.scrub` logs %-of-bar + 8px grid-bar + sentence on touch/release;
  drag samples are buffered and flushed every 200ms as ONE summary event (pct/bar swept
  + sentences crossed) so a fast drag doesn't flood Sentry; per-sample trail →
  `window.__seekLog`. e2e: a full pointerdown→drag→pointerup gesture asserts release
  seeks forward + plays (never snaps to ~0).
- **Post-merge round 10 (2026-06-18) — footnote markers = phantom sentences
  (off-by-one) + stale-playhead preview.** The `text=`/`hit=` scrub logs (round 9)
  showed `seg=3 s=3 text="[4]"`: a footnote marker `[4]` was its OWN sentence,
  which (a) shifted every later sentence index by one — the off-by-one — and (b) was
  a ~0.2s target, so releasing near it lit the NEXT sentence a beat later (the
  "playback vs highlight confusion"). KEY FINDING: `Intl.Segmenter` NEVER isolates an
  inline `[4]` (tested: it keeps `"[4] Today…"` together), so a standalone `[4]`
  sentence means it's alone in its own leaf BLOCK within the segment (e.g. a
  blockquote/list/multi-`<p>` container renders ≥2 leaf blocks) — and the chunk floor
  can't merge it (per-block, nothing adjacent in-block). FIX: `wrap-sentences` skips a
  leaf block whose entire text is a bare footnote/section marker
  (`/^[[(]?\s*\d{1,4}\s*[.\])]?$/` — `[4]`,`(4)`,`12.`,`5)`) — leaves the text but
  gives it no sentence index/weight/span, so it's never a seek stop or highlight
  target; inline markers stay part of their sentence. RULE: a "sentence" for
  seek/highlight is a wrapped span; reference chrome (footnote refs, lone section
  numbers) must be excluded at wrap time or it desyncs indices. Also fixed
  `MiniPlayer.scrubStart` seeding `previewSentence` from `state.currentTime` (which
  LAGS right after a seek) — a quick re-grab flashed the highlight to the stale
  sentence; now only `seeking:true` on touch, and the first onDrag sets the preview
  from the finger.
- **Post-merge round 11 (2026-06-19) — UNIFY footnote handling across audio +
  display (the real seam).** The round-10 wrap-skip fixed DISPLAY only; the AUDIO
  path (`markdownToSpeakableText`) is a SEPARATE derivation from the same markdown and
  did NOT collapse footnotes — so the two could disagree (audio voiced/silenced "[5]"
  while display dropped it → a small timing seam). User's framing: "audio and display
  should agree; chunk paragraphs then sentences using the SAME criteria." KEY FACT
  (user-confirmed): Gemini TTS already renders "[5]" as SILENCE (doesn't read it) —
  which is why the desync was subtle. Fix: ONE footnote criterion centralized in
  `sentence-split.ts` — `FOOTNOTE_REF=/\[\d{1,3}\]/g` + `stripFootnoteRefs()` +
  `isMarkerOnly()` — consumed by BOTH pipelines: (a) `markdownToSpeakableText` strips
  inline refs so they're never spoken (removes the silent gap → audio timeline matches
  the footnote-free sentence weights); (b) `wrap-sentences` uses `isMarkerOnly` to drop
  a marker-only block as a display sentence. ELEGANT: because `segmentMarkdown` already
  drops a segment whose spoken text is empty, a paragraph that is ONLY a footnote
  auto-drops at the PARAGRAPH level too — same criterion applied hierarchically
  (paragraphs → sentences), no extra code. Stripping the spoken text changes the
  content-addressed audio hash → **busts the cache** (one-time re-synth; user OK'd).
  Guards: refs capped at 1–3 digits so "(2024)"/"[2024]"/"[sic]" are untouched. RULE:
  there are TWO segmentation derivations from the markdown — spoken (audio, via
  `markdownToSpeakableText` → the cache key) and display (sentences, via
  `wrap-sentences`/`chunkRanges`); any "what counts as content" rule (footnotes,
  markers) must be applied to BOTH from a shared predicate or they drift.
- **Post-merge round 12 (2026-06-19) — PARAGRAPH coalescing (the sentence floor, one
  level up).** Short sentences already collapse via `mergeShortChunks` (sentence-split,
  forward + trailing-backward); there was NO paragraph-level equivalent, so tiny
  one-line paragraphs / footnote remnants were their own clip + seek unit. User: apply
  the same collapse at the PARAGRAPH level — "paragraphs shorter than threshold
  concatenated into neighbours, 2 passes (forward + backward) to avoid edge cases, and
  prevent a paragraph exceeding ~2min." Added `coalesceShortSegments` in
  `segmentMarkdown` (THE single seam both the view page AND the TTS route call → display
  and audio stay in lockstep by construction). Design: MIN_PARAGRAPH_SECONDS=30,
  MAX_PARAGRAPH_SECONDS=120 (text-only `estimateSeconds` = spokenWeight÷CHARS_PER_SEC,
  shared with the sentence floor). TWO passes: (1) forward — a short paragraph absorbs
  the following; (2) backward — a cap-blocked / tail short paragraph attaches to its
  previous. Only paragraph↔paragraph merges — headings/lists/blockquotes are
  ANCHORS (kept as their own segment AND they break a merge run, so section headings
  stay navigable; gated on `token.type === "paragraph"`). Merged `raw` joined with a
  blank line so the reading view still shows BOTH paragraph breaks — the merge is only
  the audio-clip / seek-unit boundary, not a visual change. Cap means two long
  paragraphs never merge and a short one wedged between two near-cap ones stays short
  (acceptable leftover). Changes per-segment spoken → busts those cache entries
  (intended). NATURALLY-long (>2min) single paragraphs are LEFT INTACT — not split
  (splitting would break the 1 segment = 1 visual paragraph = 1 clip model; flagged to
  user as a separate decision). GOTCHA: the existing markdown-segments tests used tiny
  1-line paragraphs that now coalesce — rewrote them with a `para(tag, sec)` helper
  (≥floor so they stay distinct) + added coalesce tests. RULE: there are now TWO size
  floors — sentence (`mergeShortChunks`, ~10s, display-only) and paragraph
  (`coalesceShortSegments`, 30s–120s, in `segmentMarkdown` → display + audio); both use
  the shared `estimateSeconds` heuristic.
- **Post-merge round 13 (2026-06-19) — REMOVED the footnote regexes (supersedes
  rounds 11/12's footnote special-casing) for a generic size-based fold.** Review
  insight: the footnote-specific regexes (`FOOTNOTE_REF`/`stripFootnoteRefs`/
  `isMarkerOnly`) were mostly redundant with the generic size collapses we already
  have — sentence chunk-floor (`mergeShortChunks`, within a block) + paragraph
  coalesce (`coalesceShortSegments`, round 12). The ONLY case the generics couldn't
  reach: a footnote rendered as its own LEAF BLOCK inside a multi-block segment
  (per-block segmentation has no in-block neighbour to merge it with). Fix: in
  `wrap-sentences`, a leaf block too short to be its own sentence
  (`estimateSeconds < TINY_BLOCK_SECONDS ≈ 3s`) **folds into the PREVIOUS sentence's
  index** (its spans highlight with it, weight added) instead of minting a phantom
  seek stop — purely by SIZE, no pattern. Only bites in multi-block segments (a
  standalone short paragraph/heading is the only block → nothing to fold into →
  keeps its own index), and well below the 10s sentence floor so real short list
  items/headings are untouched. Removed `stripFootnoteRefs` from `speakable-text`
  (Gemini already silences "[5]"; leaving it in spoken is fine) — which busts the
  audio cache again. RULE: there are now THREE size-based collapses, no
  content-pattern matching — sentence floor (within block), tiny-block fold (across
  blocks, in wrap), paragraph coalesce (segments) — all using shared `estimateSeconds`.
  Pathological source (every sentence on its own line) → user's call: it's "by design
  or use Refine-with-LLM," not something to chase deterministically.
  GOTCHA (cost me a CI-red round): round-12 paragraph coalescing broke several e2e
  specs that seed tiny 1-line-paragraph snippets and assert multi-clip queues
  (`background-audio`, `player-queue`, `paragraph-playback`) + the refine-stream
  preview (`snippet-refine`, which also runs `segmentMarkdown`). Lengthen any such
  fixture past the ~30s floor (a `longPara(lead)` helper) so paragraphs stay distinct
  clips. When you change a size floor, grep tests for multi-segment assertions
  (`seg-1`/`seg-2`, `"n/2"`, `refine-seg-*`).
- **Post-merge round 14 (2026-06-19, on PR #114 `align/plan-reading`) — gap-tap →
  nearest sentence + drop the chunk floor to 3s.** Two on-device fixes once forced
  alignment (real per-sentence times) made the old estimate-drift mitigations
  unnecessary. (1) **Tap-in-gap collapsed to the paragraph TOP** (the "tapped
  paragraph 21, started from the top" report). Round 9 added the `hit` flag but only
  LOGGED the miss; the fallback still went to sentence 0. Confirmed in preview Sentry:
  `seek.tap seg=20 sentence=0 frac=0.0 hit=false text="<whole paragraph>"` while
  `align.applied seg=20 n_sentences=5` (spans DID exist) — so it was a span MISS, not
  a wrapping failure. Root: a tap on the seg div's 8px padding, a line-end, or an
  inter-sentence whitespace gap makes `e.target` the BLOCK element (`<p>`/seg div),
  so `closest("[data-sentence]")` finds nothing. Fix in `SnippetView.sentenceOf`: on
  a miss, resolve what's actually under the pointer — `caretNodeFromPoint(x,y)`
  (caretRangeFromPoint || caretPositionFromPoint) → its span; else the geometrically
  `nearestSentenceSpan` within the tapped seg (line proximity ×1000 dominates
  horizontal, scans all client rects since a span wraps lines). Only a genuine
  single-chunk paragraph now reaches index-0/`hit=false`. `sentenceOf` takes the
  full MouseEvent (clientX/clientY) now. e2e: a `page.mouse.click` in the left
  padding at a MIDDLE line of sentence 1 lands in sentence 1's window, not the top
  (`sentence-seek.spec.ts`). RULE: never fall a missed tap to sentence 0 — resolve by
  caret/geometry; index-0 is only correct when there are no spans. (2) **Chunk floor
  10s → 3s** (`MIN_CHUNK_SECONDS` in sentence-split.ts). The round-8 10s floor (tuned
  to mask ~15% char-estimate drift on encyclical prose) was visibly OVER-coalescing —
  folding ordinary 5–9s sentences into neighbours so a tap/highlight spanned a run of
  text the reader didn't expect. Forced alignment gives real times, so the drift that
  justified a large floor is gone; 3s now only pulls up genuinely-tiny fragments. All
  `chunkRanges` unit tests still pass (the short-trio still collapses to 1, longs stay
  separate); updated the stale "~10s floor" comments in both UI specs.
- **Process:** CI only runs on PRs targeting `main`, so stacked PRs to a non-main
  base get NO CI. Since I can't merge between items, collapsed to a SINGLE feature
  branch `feat/sentence-seek-v2` + one PR (#109) to main with one COMMIT per item
  — each item small/reviewable per-commit, every push CI-verified. (Don't try
  per-item PRs to a feature base here — they're CI-dark.) Transient CI flake seen:
  `supabase/setup-cli@v1` `version: latest` can Gateway-Time-out resolving the
  latest release → the `ui` job fails before the DB starts; just re-run, it's not
  your code (fast `checks` job stays green).
