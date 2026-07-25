---
name: audio-player
description: "Global audio queue player (persistent mini-player, MSE engine, mediaSession) + paragraph-by-paragraph playback with synced highlighting. Builds on the Vertex TTS pipeline."
metadata: 
  node_type: memory
  type: project
  originSessionId: 2bfc5a54-b12a-46c2-a668-d52b953804e9
---

The snippet TTS audio (see [[vertex-tts]]) is played by a **global queue player**
(PRs #48 "Option C", #49 "paragraph playback"), all merged to main.

**Architecture.** `PlayerProvider` lives in the **root layout** (`src/app/layout.tsx`),
above the per-page providers, so playback + the bottom `MiniPlayer` survive
MainNav's tab navigations. It owns one shared `<audio>` + an imperative
`AudioEngine` (`src/lib/audio-engine.ts`) + a pure reducer (`src/lib/player-queue.ts`:
`tracks/currentIndex/...`, NEXT/PREV/GO_TO/ENDED). `usePlayer()` exposes
`playQueue/playSnippet/toggle/next/prev/goTo/seek`. mediaSession (metadata +
play/pause/next/prev/seek + setPositionState, guarded on finite duration) gives
lock-screen/background control.

**Engine = MSE primary + native fallback.** `createAudioEngine()` picks by
`MediaSource.isTypeSupported('audio/mpeg')`. MSE: `fetch(track.url)` →
`appendBuffer` with a single-in-flight pending queue; in-buffer seek (no server
Range needed); prefetch warms the immutable `?v=` URL of the next track for a
fast (not bit-perfect — MP3 padding) swap. Native: plain `<audio src>`.

**CSP GOTCHA (prod-relevant, cost an hour):** MSE points `<audio>` at a `blob:`
URL. `next.config.ts` CSP had `default-src 'self'` and no `media-src`, which
**blocked blob: media → MSE playback failed in the browser (prod included)**.
Fix already in main: `media-src 'self' blob:`. If audio silently won't play,
check the CSP for `media-src` before anything else.

**Paragraph playback + highlight (#49).** Each paragraph is its OWN audio track,
so **current track index === highlighted paragraph** (exact sync, no timing
estimation). `src/lib/markdown-segments.ts` `segmentMarkdown(body)` uses
`marked.lexer` (a list/blockquote stays ONE block; hr/empty dropped) → the single
source of truth feeding the rendered blocks, the audio text, and the cache key
(so they align 1:1, client/server agree). TTS route takes `?seg=N` (paragraph N's
spoken text, its own content-addressed cache entry). `QueueTrack` carries
`groupId`(=snippetId)+`segmentIndex`; SnippetView's Rendered tab renders tappable
per-paragraph blocks, Play enqueues them, the active one gets an amber highlight,
tap → `goTo`. Paragraph mode segments the markdown and ignores the whole-snippet
`speech_text` override (fine for pasted prose).

Tests: unit (reducer, segmentMarkdown, snippet-audio, native engine), api
(`?seg`), e2e (`player-queue.spec`, `paragraph-playback.spec`) — note jsdom has
no MSE so the engine's MSE path is e2e-only (Playwright chromium has it).
Possible future: "excerpts" rename (deferred), true gapless (server re-encode),
Range/206 to harden the native-fallback scrubber. Relates to [[vertex-tts]].

**UPDATE — audio is now AAC-LC in fragmented MP4 (PR: feat/aac-fmp4-streaming).**
The MP3/lamejs pipeline was replaced because **iOS Safari MSE/MMS only streams
AAC** (not MP3/Opus/FLAC), so iOS couldn't play the chunked MP3 stream ("Couldn't
play"). Fragmented MP4 + AAC-LC (`audio/mp4; codecs="mp4a.40.2"`) is the one
format that streams on **iOS 17.1+ ManagedMediaSource** + Android MediaSource +
native `<audio>`. Engine picks `MediaSource ?? ManagedMediaSource` (iOS exposes
only Managed; needs `disableRemotePlayback=true`); non-MSE falls back to native
`<audio>` requesting `&buffered=1` → server returns a complete Content-Length'd
**Range(206)** response (iOS native can't play a chunked, length-less stream).
Encoder: **vendored WASM build of `vo-aacenc` (Apache-2.0)** in `src/lib/vendor/`
— pure WASM, no native binary/ffmpeg. KEY BUILD GOTCHA: build with emscripten
`ENVIRONMENT=web` (+ `SINGLE_FILE`), because the default node glue calls
`createRequire`, which Next/webpack stubs out → `createRequire is not a function`
at runtime. `fmp4.ts` muxes via `mp4-muxer` (fragmented mode is forward-only +
flushes fragments incrementally → real streaming). Cache stores `.m4a`/`audio/mp4`
with the format folded into the key. Relates to [[vertex-tts]].

**UPDATE — gapless queue playback (Android background-audio fix, branch
`feature/fix-android-bg-audio`).** Symptom: a queued snippet playlist dropped
after 2–3 clips when the app was backgrounded / phone locked on Android (fine in
foreground). Root cause was NOT missing mediaSession (it was already wired) — it
was the engine's **per-clip teardown**: every clip did `removeAttribute('src')`+
`load()` + a fresh `MediaSource`, leaving a silent gap. Chrome opts a page OUT of
freezing *only while it's playing audio*, so each gap let the backgrounded page
freeze / drop audio focus, and the rejected `play()` was swallowed → permanent
stall. Fix: on real `MediaSource` (Android/desktop Chrome) the engine is now
**gapless** — ONE MediaSource + ONE SourceBuffer in `'sequence'` mode for the whole
queue (`engine.setQueue`), boundaries reported via `onTrackChange`→reducer
`TRACK_CHANGED`; time/seek mapped back to per-clip so the scrubber is unchanged.
**iOS is untouched by construction**: `gaplessSupported()` is false for
ManagedMediaSource, so iOS keeps the per-clip `ENDED`-driven path. mediaSession
wiring extracted to `src/lib/media-session.ts` (unit-testable). CI can't reproduce
real backgrounding (see [[ci-audio-test-limits]]) so it asserts the no-gap
invariant (`background-audio.spec.ts`: no `emptied`/`pause` between clips) + the
gapless unit contract (`audio-engine-gapless.test.ts`). PR #54, merged + verified
working on Android.

**FOLLOW-UP — unify gapless across iOS (branch `feature/gapless-ios-unification`,
PR open, pending iOS device verification).** Extends gapless to iOS 17.1+
`ManagedMediaSource` too: `gaplessSupported()` is now just `mseSupported()` (drops
the Managed exclusion); the per-clip `loadMse` (~79 lines, a near-duplicate of the
gapless pump) is DELETED and `useMse` collapses into `gapless` — so the engine is
now **two** strategies, MSE-gapless vs native (iOS < 17.1). `loadGapless` sets
`disableRemotePlayback` on MMS (needed for `sourceopen`). Net simpler engine. iOS
background continuity CANNOT be CI-verified (WebKit≠Safari, no MMS/AAC on Linux),
so the PR is **explicitly gated on the user's on-device iOS test before merge**.

**UPDATE — forward-buffer back-pressure + clip-fetch breadcrumb (PR #85,
`chore/sentry-triage`).** Sentry triage surfaced `QuotaExceededError` on
`appendBuffer` (228 events, READER-APP-2): the gapless engine appended the WHOLE
queue onto the one `'sequence'` SourceBuffer, so on a memory-tight device it filled
the per-SourceBuffer quota with UNPLAYED audio and then quota-threw with nothing
behind the playhead to evict → permanent stall. Fix: `pump()` now stops appending
once it's **`MAX_BUFFER_AHEAD` (90s)** ahead of the playhead, and `onTime`
(timeupdate) re-drives the pump as the buffer drains — so `warmAhead` still warms
synthesis but the SourceBuffer never accumulates >90s of unplayed audio. The
existing quota+evict path stays as a backstop (and now always has played history
behind the playhead to free). **Don't reintroduce unbounded ahead-buffering.**
Also: transient clip-`fetch` failures (a `TypeError` per the fetch spec) are now a
**`onNetworkError` breadcrumb** (`clip.network_error`), NOT `captureError`
(READER-APP-5 noise); genuine HTTP non-2xx still reports via `onError`. The engine
exposes signals as callbacks; `PlayerProvider` maps error→`captureError`,
recovery/observability (`onEvict`/`onModeUnsupported`/`onNetworkError`)→`breadcrumb`.

iOS test #1 result: background playback works for **cached** clips but stopped on
**uncached** ones. Root cause: the gapless append is SERIAL (reads one clip's
stream fully before fetching the next), and on a cache miss the TTS route streams
cold synthesis at ~1x real-time, so the buffer never gets ahead of the playhead →
the next clip's synthesis latency underruns it → iOS stops background audio (loses
the "playing audio" freeze-exemption) → the in-flight fetch dies → permanent stop.
(Cached = instant fetch = whole queue buffers way ahead = fine.) Fix: `warmAhead`
pre-synthesizes/caches the next `WARM_AHEAD`=3 clips in PARALLEL during the current
clip's playback, so the in-order append fetches become cache hits and the buffer
stays ahead. Pending iOS re-test. If still dropping, next levers: larger warm
window / warm the whole queue on start / handle MMS `startstreaming`/`endstreaming`.
Relates to [[vertex-tts]], [[ci-audio-test-limits]].
