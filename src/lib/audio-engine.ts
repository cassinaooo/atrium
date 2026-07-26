import type { QueueTrack } from "./snippet-audio";

// Imperative audio engine that drives ONE shared <audio> element. No React, so
// it's the seam between player state and the DOM/MSE and is unit-testable with a
// fake element. Audio is AAC-LC in fragmented MP4. Two strategies, chosen once
// at init:
//   - GAPLESS MSE (the whole MediaSource family — Android/desktop Chrome's
//     MediaSource AND iOS 17.1+'s ManagedMediaSource): ONE MediaSource + ONE
//     SourceBuffer in 'sequence' mode for the WHOLE queue. Every clip is appended
//     onto it, so playback never stops between clips. This is the fix for the
//     background-audio drop: with no silent gap, the page keeps "playing audio"
//     and the OS never freezes it / drops audio focus. The engine reports clip
//     boundaries via onTrackChange so the UI index stays in sync. On iOS the
//     element needs `disableRemotePlayback` for ManagedMediaSource to open.
//   - Native (older iOS / anything without MSE): plain `el.src`, which plays the
//     buffered+Range fMP4 the server hands native clients (`&buffered=1`), one
//     clip at a time, advanced by the reducer's ENDED. prefetch warms the next
//     clip's immutable `?v=` URL in the HTTP cache (the gapless path appends the
//     whole queue up front, so it needs no separate prefetch).

export interface EngineCallbacks {
  // `durationFinal` is true when `duration` came from a TRUSTWORTHY source (the
  // server's X-Audio-Duration, a known next-clip boundary, or el.duration after
  // endOfStream) — vs a provisional live `bufferedEnd` estimate that can plateau
  // mid-stream. A deferred sentence-seek must not resolve until it's true, or it
  // can land against a partial duration (the "tapped the last sentence, played a
  // middle one" bug on a cold stream).
  // `cached` is true when this clip was served from a COMPLETE buffer (cache hit /
  // buffered synth — it carried X-Audio-Duration) vs a cold stream. Lets telemetry
  // record cache hit/cold per seek (a cold clip is the slow, drift-prone path).
  onTime(currentTime: number, duration: number, durationFinal: boolean, cached: boolean): void;
  onBuffered(end: number): void;
  onEnded(): void;
  onPlaying(): void;
  onPaused(): void;
  // The element entered `waiting`/`stalled` — playback underran the buffer (a seek
  // into not-yet-buffered audio, or a cold stream falling behind). Distinct from
  // onPaused (a deliberate stop). Surfaced so the "frozen scrubber" path is
  // queryable; non-fatal, recovers when data arrives.
  onStall?(): void;
  // The element is PLAYING and currentTime is advancing, but the `timeupdate` event
  // has stopped firing (>1s) — so the UI clock/knob/highlight (fed only by onTime via
  // timeupdate) would freeze while audio plays on. Diagnostic; the 4Hz poll keeps the
  // UI live regardless. Fired once per stall episode.
  onTimeupdateStall?(): void;
  // The element's play() promise REJECTED — usually an AbortError when a pause/seek
  // interrupted an in-flight play (the suspected rapid-scrub freeze). Diagnostic only;
  // the element may stay paused while the app still intends to play.
  onPlayError?(err: unknown): void;
  onError(err: unknown): void;
  // Gapless only: the playhead crossed into queue clip `index`. Lets the provider
  // sync currentIndex (highlight + MiniPlayer title) without a reload.
  onTrackChange?(index: number): void;
  // Gapless only: played audio was evicted to free a FULL SourceBuffer. This is
  // recovery, not an error — surfaced (as a breadcrumb, not an exception) so
  // buffer pressure stays observable. Evictions far beyond "long snippet on a
  // memory-tight device" flag a possible runaway-buffer regression instead of
  // being silently papered over by the recovery.
  onEvict?(detail: { start: number; end: number }): void;
  // Gapless only: the SourceBuffer rejected 'sequence' mode (the gapless concat
  // assumption). Usually non-fatal — the engine fixes the mode and concatenation
  // still works — but surfaced (breadcrumb, not exception) so a real engine
  // incompatibility shows up instead of hiding behind the swallowed setter error.
  onModeUnsupported?(detail: { requested: string; actual: string }): void;
  // A clip-fetch hit a transient network failure (offline blip, DNS, reset, a
  // mid-stream interruption) — best-effort streaming, not an actionable bug.
  // Surfaced as a breadcrumb (not a captured exception) so the audio path stops
  // minting low-signal Sentry issues for ordinary mobile-network flakiness;
  // genuine HTTP failures still go through onError.
  onNetworkError?(err: unknown): void;
}

export interface AudioEngine {
  // True when the gapless single-SourceBuffer strategy is active (any MediaSource
  // family — real MediaSource or iOS ManagedMediaSource). The provider drives
  // playback via setQueue() in this mode and via load() (native) otherwise.
  readonly gapless: boolean;
  attach(el: HTMLAudioElement, cb: EngineCallbacks): void;
  // Gapless: build one continuous timeline from `tracks` starting at `startIndex`.
  // Non-gapless: falls back to loading just the start track (the provider uses the
  // per-clip ENDED flow there).
  setQueue(tracks: QueueTrack[], startIndex: number): void;
  load(track: QueueTrack): void;
  // Gapless: jump to queue clip `index` by seeking within the buffered timeline.
  // Returns false if that clip isn't buffered yet (or non-gapless), so the caller
  // can rebuild via setQueue instead. No-op gap, so lock-screen next/prev stay
  // gapless once the queue is buffered.
  goTo(index: number): boolean;
  play(): void;
  pause(): void;
  // Set the playback rate (1 = normal) on the shared element. Applies to BOTH
  // strategies (it's a native element property, not MSE-specific). Persisted via
  // `defaultPlaybackRate` too, so it survives the `load()` each clip triggers.
  setPlaybackRate(rate: number): void;
  // Enable/disable the inter-paragraph HOLD (encoded-silence pads) at runtime.
  // Pass the hold-asset URL to turn the gap ON (fetches the asset lazily), or
  // `null` to turn it OFF (no further pads appended). Driven by the Settings →
  // ACCESSIBILITY "Screen reader gaps" toggle via the PlayerProvider, so a
  // mid-session flip takes effect without a reload. Already-appended pads stay
  // in the buffered timeline; the change applies to subsequent boundaries.
  setHold(holdUrl: string | null): void;
  seek(seconds: number): void;
  // The element's CURRENT per-clip playback time (s). Lets a seek caller read where
  // playback ACTUALLY landed (vs the intended target) — e.g. to detect a clamp when
  // a seek targeted unbuffered audio. 0 when not ready.
  currentClipTime(): number;
  // Ramp the element volume to `to` (0..1) over `ms` (rAF). ms<=0 sets it
  // instantly. Used by the sentence-seek "rendering" wait to ease the sound DOWN
  // while a tapped clip synthesizes (instead of a hard cut) and back UP on resume.
  fade(to: number, ms: number): void;
  // Fade in only AFTER the element finishes seeking (mutes the brief pre-seek
  // position so a sentence-seek doesn't leak a blip of the wrong audio on resume).
  fadeInAfterSeek(to: number, ms: number, onLanded?: (clipTime: number) => void): void;
  // Buffer up to `seconds` into the current clip even past back-pressure (lets a
  // far sentence-seek target actually buffer). 0 restores normal back-pressure.
  setBufferGoal(seconds: number): void;
  prefetch(url: string | null): void;
  // Hard-stop: pause + tear down the source so audio actually stops; the instance
  // stays reusable (unlike destroy()).
  stop(): void;
  destroy(): void;
}

// AAC-LC in MP4 — the one codec/container iOS MSE/MMS streams (and everything
// else plays). Kept as a literal here (not imported from the server-only fmp4
// module) so the encoder WASM never reaches the client bundle.
const MIME = 'audio/mp4; codecs="mp4a.40.2"';

// MediaSource on Chrome/Android + desktop; ManagedMediaSource on iOS 17.1+
// (iOS doesn't expose plain MediaSource). Same append API for both.
type MediaSourceCtor = typeof MediaSource;
function getMediaSourceCtor(): MediaSourceCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { MediaSource?: MediaSourceCtor; ManagedMediaSource?: MediaSourceCtor };
  return w.MediaSource ?? w.ManagedMediaSource;
}
function usingManagedMediaSource(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { MediaSource?: unknown; ManagedMediaSource?: unknown };
  return !w.MediaSource && !!w.ManagedMediaSource;
}

export function mseSupported(): boolean {
  const Ctor = getMediaSourceCtor();
  return !!Ctor && typeof Ctor.isTypeSupported === "function" && Ctor.isTypeSupported(MIME);
}

// Gapless covers the whole MediaSource family: real MediaSource (Android/desktop
// Chrome) AND iOS 17.1+ ManagedMediaSource — both support a single long-lived
// SourceBuffer in 'sequence' mode. Only clients with no MSE at all (e.g. iOS <
// 17.1) fall back to the native per-clip path. (Kept distinct from mseSupported
// so the gating intent is named; today they coincide.)
export function gaplessSupported(): boolean {
  return mseSupported();
}

// Per-queue gapless bookkeeping. clipStarts[k] is the timeline start time of the
// (baseIndex + k)-th queue clip; clipStarts[0] is always 0.
interface GaplessState {
  tracks: QueueTrack[];
  baseIndex: number;
  sb: SourceBuffer | null;
  pending: Uint8Array[];
  appendingIndex: number; // queue index currently being streamed in
  streamDone: boolean; // current clip's fetch fully read
  clipStarts: number[];
  // TRUE per-clip duration (s) from the server's X-Audio-Duration header, indexed
  // like clipStarts (local clip index = queueIndex - baseIndex). Authoritative —
  // used instead of guessing a clip's length from buffering progress, which reads
  // far short while the clip streams and lands sentence-seeks near the paragraph
  // start. Absent on a cold streamed miss → we fall back to the buffering estimate.
  clipDur: number[];
  lastNotified: number; // last queue index reported via onTrackChange
  abort: AbortController | null;
  warmed: Set<string>; // clip URLs already look-ahead warmed (dedupe)
  stalled: boolean; // a fatal append/media error stopped feeding this queue
  // Timeline second the pump must buffer UP TO even past MAX_BUFFER_AHEAD — set
  // while a far sentence-seek waits for its (beyond-90s) target, so back-pressure
  // doesn't cap the buffer below the seek target and strand it. 0 = normal.
  bufferGoal: number;
  // Queue indices AFTER which an inter-paragraph HOLD (encoded silence) was
  // appended into the stream. The pad lives inside clip k's timeline interval
  // (clipStarts stay SAMPLE starts, so goTo/seek skip pads by construction);
  // onTime remaps the pad region to the NEXT clip at 0:00 for reporting.
  padded: Set<number>;
}

// How many clips ahead of the in-order append to pre-synthesize/cache. The
// serial append only ever reads one clip's stream at a time; on a cache MISS the
// TTS route streams synthesis at ~1x real-time, so without warming the buffer
// never gets ahead of the playhead and the next clip's synthesis latency
// underruns it — which on iOS background stops playback for good. Warming the
// next few clips in PARALLEL (while the current one plays and the page is alive)
// makes their in-order append fetches cache hits, keeping the buffer ahead.
const WARM_AHEAD = 3;

// Seconds of already-played audio to keep behind the playhead when evicting to
// make room in a full SourceBuffer. The whole queue is appended onto ONE buffer
// (gapless), so a long snippet eventually hits the browser's per-SourceBuffer
// quota; we then drop the oldest played audio (everything before
// currentTime - EVICT_MARGIN) to let the append continue. 2 minutes keeps a
// generous seek-back window buffered while still reclaiming plenty of space on a
// long snippet.
const EVICT_MARGIN = 120;

// Cap on how many seconds of NOT-YET-PLAYED audio the serial append may run ahead
// of the playhead. The whole queue feeds ONE 'sequence' SourceBuffer, so without
// a cap the pump buffers the entire snippet up front; on a memory-tight device
// that fills the browser's per-SourceBuffer quota with unplayed audio and then
// quota-throws with nothing behind the playhead to evict — a permanent stall
// (READER-APP-2: 228 events). With this cap the append pauses once it's this far
// ahead and the playing element's `timeupdate` re-drives the pump as the buffer
// drains, so unplayed audio never piles up faster than it's consumed. 90s keeps a
// large underrun-proof lead for background playback while bounding memory (total
// buffered ≈ EVICT_MARGIN behind + this ahead); the quota+evict path stays as a
// backstop for the rare case the playhead has a long played history behind it.
const MAX_BUFFER_AHEAD = 90;

class Engine implements AudioEngine {
  private el: HTMLAudioElement | null = null;
  private cb: EngineCallbacks | null = null;
  // Inter-paragraph HOLD (the SR beat): ~1s of encoded silence appended between
  // clips so the queue keeps PLAYING through paragraph boundaries (a genuinely
  // silent gap is what kills background audio) while the cursor-follow tick
  // ("23 of 57") is spoken into the silence. The asset is produced by the SAME
  // vendored encoder as every clip, so its fragments are append-compatible.
  // Absent/failed asset ⇒ no pads — strictly a graceful enhancement.
  private holdUrl: string | null;
  private holdBytes: Uint8Array | null = null;
  private holdFetching = false;
  // The hold asset's exact duration (s). Lets the pad remap key on the KNOWN
  // next-clip boundary (clipStarts[k+1] - holdSeconds) even when clip k carried
  // no X-Audio-Duration (a cold streamed miss) — without it, header-less clips
  // fired TRACK_CHANGED at pad END, so the SR tick spoke OVER the next
  // paragraph's first words (device round 8). MUST match the asset: sr-hold.m4a
  // is generated by scripts/extend-silence-fixture.mjs (0.512s per fragment).
  private holdSeconds: number;
  // `gapless` (any MediaSource family) vs native: the one axis that picks the
  // strategy. resolveUrl/prefetch/load only matter on the native branch.
  readonly gapless: boolean;

  private mediaSource: MediaSource | null = null;
  private objectUrl: string | null = null;
  private fetchAbort: AbortController | null = null;
  private prefetchAbort: AbortController | null = null;
  private gap: GaplessState | null = null;
  // A 4Hz fallback timer that reports time independent of the `timeupdate` event.
  // After some seeks the MSE element keeps PLAYING (currentTime advances) but stops
  // firing `timeupdate` — so the UI clock/knob/highlight (fed only by onTime → the
  // clock store) freeze while the audio plays on. Polling el.currentTime keeps the UI
  // live regardless. Runs only while playing (started on `playing`, stopped on pause).
  private timePollId: ReturnType<typeof setInterval> | null = null;
  // The user's chosen playback rate (1 = normal), re-asserted on every clip load
  // (a load() resets the element's playbackRate to its defaultPlaybackRate).
  private rate = 1;

  constructor(gapless: boolean, holdUrl: string | null = null, holdSeconds = 1.536) {
    this.gapless = gapless;
    this.holdUrl = holdUrl;
    this.holdSeconds = holdSeconds;
  }

  // Fetch the hold asset once, lazily, off the critical path. Any failure just
  // means no pads this session.
  private ensureHold(): void {
    if (!this.holdUrl || this.holdBytes || this.holdFetching) return;
    this.holdFetching = true;
    const url = this.holdUrl;
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => {
        this.holdFetching = false;
        // Guard against a race: if the hold was turned OFF (holdUrl cleared, or
        // swapped) while this fetch was in flight, don't re-enable pads with the
        // stale bytes.
        if (b && this.holdUrl === url) this.holdBytes = new Uint8Array(b);
      })
      .catch(() => {
        this.holdFetching = false;
      });
  }

  setHold(holdUrl: string | null): void {
    if (holdUrl === this.holdUrl) return;
    this.holdUrl = holdUrl;
    if (!holdUrl) {
      // OFF: drop the cached silence so no further boundary gets padded.
      this.holdBytes = null;
      return;
    }
    // ON: fetch the asset (lazily; no-op if it's somehow already resolved).
    this.holdBytes = null;
    this.ensureHold();
  }

  attach(el: HTMLAudioElement, cb: EngineCallbacks): void {
    this.el = el;
    this.cb = cb;
    // Kick the hold-asset fetch at mount so it's resolved long before the first
    // paragraph boundary (setQueue re-kicks as a belt-and-braces).
    this.ensureHold();
    // The fallback time poll (see field comment) starts on `playing` and stops on
    // `pause`/`ended` (startTimePoll/stopTimePoll) — it only has a job WHILE playing
    // (a stalled `timeupdate` with the element still advancing). Previously it ran a
    // 4Hz `setInterval` for the whole app session (idle Home included), waking the
    // CPU ~4×/sec forever; now it's silent unless audio is actually playing.
    // `timeupdate` goes through a wrapper that timestamps it, so the poll can tell a
    // genuine event-driven report from the fallback (and flag a `timeupdate` stall).
    el.addEventListener("timeupdate", this.onTimeupdate);
    el.addEventListener("durationchange", this.onTime);
    // A seek into not-yet-buffered audio STALLS, and `timeupdate` doesn't fire
    // while stalled — so without these the scrubber/highlight froze at the OLD
    // position even though the seek landed. Reporting time on the seek/stall
    // transitions jumps the UI to the seeked spot immediately.
    el.addEventListener("seeking", this.onTime);
    el.addEventListener("seeked", this.onTime);
    el.addEventListener("waiting", this.onTime);
    // Separately surface the underrun itself (onTime reports position; onStall
    // reports that playback couldn't continue) so a frozen scrubber is queryable.
    el.addEventListener("waiting", this.onStall);
    el.addEventListener("stalled", this.onStall);
    el.addEventListener("progress", this.onProgress);
    el.addEventListener("ended", this.onEnded);
    el.addEventListener("playing", this.onPlaying);
    el.addEventListener("pause", this.onPaused);
    el.addEventListener("error", this.onErr);
  }

  private lastTimeupdateAt = 0; // perf.now() of the last real `timeupdate` event
  private lastPollT = -1; // el.currentTime at the previous poll
  private tuStallReported = false; // once-per-episode guard for audio.timeupdate_stall

  // The real `timeupdate` event: stamp it (so the poll can detect a stall) then report.
  private onTimeupdate = () => {
    this.lastTimeupdateAt = typeof performance !== "undefined" ? performance.now() : 0;
    this.onTime();
  };

  // 4Hz fallback: re-report time while the element is PLAYING, so a post-seek
  // `timeupdate` stall (element keeps playing but stops firing the event) can't
  // freeze the UI clock/knob/highlight. No-op when paused/ended/seeking — those
  // already report via their own events, and we don't want to fight a seek.
  private pollTime = () => {
    const el = this.el;
    if (!el || el.paused || el.ended || el.seeking) {
      this.tuStallReported = false;
      this.lastPollT = -1;
      return;
    }
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    const advancing = this.lastPollT >= 0 && el.currentTime > this.lastPollT + 0.05;
    // Playing + advancing, but no real `timeupdate` for >1s → the event has stalled;
    // this poll is what keeps the UI live. Report once per episode (reset when
    // timeupdate resumes) so the stall stays observable.
    if (advancing && now - this.lastTimeupdateAt > 1000) {
      if (!this.tuStallReported) {
        this.tuStallReported = true;
        this.cb?.onTimeupdateStall?.();
      }
    } else if (now - this.lastTimeupdateAt < 1000) {
      this.tuStallReported = false;
    }
    this.lastPollT = el.currentTime;
    this.onTime();
  };

  private onTime = () => {
    if (!this.el) return;
    if (this.gap) {
      // Gapless plays one continuous timeline, but the UI expects PER-CLIP time
      // (so the scrubber/highlight match the current clip, exactly as before).
      // Map the timeline playhead back into the current clip and notify on a
      // boundary crossing (auto-advance or scrub).
      const t = this.el.currentTime;
      let k = this.localClip(t);
      // Inter-paragraph HOLD remap (reporting only): once the playhead passes
      // clip k's REAL samples into its trailing pad, report the NEXT clip at
      // 0:00 — TRACK_CHANGED fires at pad start, so the SR cursor-follow tick
      // is spoken into the silence, and the UI pre-paints the next paragraph.
      // Gated on the next clip's start + a finite duration being known (a
      // sub-second race while it starts streaming); until then we keep
      // reporting clip k, whose time the UI already clamps to its duration.
      {
        const g = this.gap;
        const dur = g.clipDur[k];
        const next = g.clipStarts[k + 1];
        // Two ways to know the playhead is inside clip k's trailing pad:
        //   (a) clip k's exact sample length (X-Audio-Duration) says so;
        //   (b) the NEXT clip's known start minus the pad's own fixed length
        //       says so — works even when clip k streamed in header-less.
        const inPad =
          next != null &&
          ((dur != null && dur > 0 && t - g.clipStarts[k] >= dur - 0.05) ||
            t >= next - this.holdSeconds);
        if (g.padded.has(g.baseIndex + k) && inPad) {
          const nextDur = this.clipDuration(k + 1);
          if (Number.isFinite(nextDur) && nextDur > 0) k = k + 1;
        }
      }
      const queueIndex = this.gap.baseIndex + k;
      if (queueIndex !== this.gap.lastNotified) {
        this.gap.lastNotified = queueIndex;
        this.cb?.onTrackChange?.(queueIndex);
      }
      const start = this.gap.clipStarts[k];
      // cached: this clip carried a server X-Audio-Duration (complete-buffer
      // response) → cache hit / buffered synth, not a cold stream.
      this.cb?.onTime(Math.max(0, t - start), this.clipDuration(k), this.isClipDurationFinal(k), this.gap.clipDur[k] != null);
      // Re-drive the append pump as playback drains the buffer: when forward-buffer
      // back-pressure has paused appends, no updateend fires, so timeupdate is the
      // only thing that resumes feeding once we're back under MAX_BUFFER_AHEAD.
      this.pump();
      return;
    }
    // Native: el.duration is the clip's real length once metadata/Range loads. The
    // native path always requests the complete buffered (Range) response, so treat
    // a known duration as "cached" for telemetry purposes.
    this.cb?.onTime(this.el.currentTime, this.el.duration, Number.isFinite(this.el.duration), Number.isFinite(this.el.duration));
  };
  private onProgress = () => {
    if (!this.el) return;
    try {
      const b = this.el.buffered;
      if (!b.length) return;
      const end = b.end(b.length - 1);
      if (this.gap) {
        // Buffered is timeline-cumulative; report it relative to the current clip.
        const start = this.gap.clipStarts[this.gap.lastNotified - this.gap.baseIndex] ?? 0;
        this.cb?.onBuffered(Math.max(0, end - start));
      } else {
        this.cb?.onBuffered(end);
      }
    } catch {
      /* buffered can throw if not ready */
    }
  };
  private onEnded = () => {
    this.stopTimePoll();
    this.cb?.onEnded();
  };
  private onPlaying = () => {
    this.startTimePoll();
    this.cb?.onPlaying();
  };
  private onPaused = () => {
    this.stopTimePoll();
    this.cb?.onPaused();
  };

  // The fallback poll runs ONLY while playing (see attach()). Idempotent so a repeat
  // `playing` event (e.g. after a stall recovers) doesn't stack timers.
  private startTimePoll(): void {
    if (this.timePollId != null || typeof setInterval !== "function") return;
    this.timePollId = setInterval(this.pollTime, 250);
  }
  private stopTimePoll(): void {
    if (this.timePollId == null) return;
    clearInterval(this.timePollId);
    this.timePollId = null;
    this.lastPollT = -1;
    this.tuStallReported = false;
  }
  private onStall = () => this.cb?.onStall?.();
  private onErr = () => {
    if (!this.el?.error) return;
    this.stopTimePoll(); // a fatal error stops playback; no `pause` is guaranteed
    // A fatal media error: stop feeding the element. Further appendBuffer() calls
    // would throw InvalidStateError ("HTMLMediaElement.error is not null") in a
    // tight loop, and in-flight clip fetches would stream synthesis into a dead
    // element. (The eviction below prevents the buffer overflow that used to cause
    // this; aborting here is the backstop against any other media error.)
    if (this.gap) {
      this.gap.stalled = true;
      this.gap.abort?.abort();
    }
    this.cb?.onError(this.el.error);
  };

  // Native (non-MSE) clients request the buffered, Content-Length'd, Range-able
  // fMP4 the server hands them; the gapless MSE path streams the fragmented one.
  private resolveUrl(url: string): string {
    if (this.gapless) return url;
    return url + (url.includes("?") ? "&" : "?") + "buffered=1";
  }

  // The provider calls this in gapless mode for the whole queue. Non-gapless
  // engines just load the start track (the provider drives per-clip advance).
  setQueue(tracks: QueueTrack[], startIndex: number): void {
    if (!this.el || tracks.length === 0) return;
    const start = Math.max(0, Math.min(startIndex, tracks.length - 1));
    if (!this.gapless) {
      this.load(tracks[start]);
      return;
    }
    this.loadGapless(tracks, start);
  }

  goTo(index: number): boolean {
    const g = this.gap;
    if (!this.gapless || !g || !this.el) return false;
    const k = index - g.baseIndex;
    if (k < 0 || k >= g.clipStarts.length) return false; // not buffered yet
    g.lastNotified = index;
    try {
      this.el.currentTime = g.clipStarts[k];
    } catch {
      /* seeking before metadata is ready */
    }
    return true;
  }

  // Hard-stop: pause the element and tear the source down so audio actually STOPS
  // (a CLEAR that only empties the queue state leaves the MediaSource playing —
  // teardownSource aborts fetches, drops the SourceBuffer, and clears el.src). The
  // engine instance + its element listeners stay intact for reuse; use destroy() for
  // unmount. Called by the provider's clear() when leaving a passage / refining.
  stop(): void {
    this.cancelFade();
    this.el?.pause();
    this.teardownSource();
  }

  // Native-only load (the gapless MSE path uses setQueue/loadGapless). One clip
  // at a time; the provider advances via the reducer's ENDED.
  load(track: QueueTrack): void {
    if (!this.el) return;
    this.cancelFade();
    this.el.volume = 1; // a prior clip may have faded out for a render
    this.teardownSource();
    this.el.src = this.resolveUrl(track.url);
    this.el.load();
    this.applyRate(); // load() reset playbackRate → default; re-assert the choice
  }

  // --- Gapless strategy: one MediaSource + one 'sequence'-mode SourceBuffer,
  // every clip appended in order so the element never stops between clips. ---
  private loadGapless(tracks: QueueTrack[], startIndex: number): void {
    const el = this.el!;
    this.cancelFade();
    el.volume = 1; // a prior session may have faded out for a render
    const Ctor = getMediaSourceCtor();
    if (!Ctor) {
      // Shouldn't happen (gapless implies a MediaSource), but stay safe.
      el.src = this.resolveUrl(tracks[startIndex].url);
      el.load();
      return;
    }
    this.teardownSource();

    // iOS ManagedMediaSource only fires 'sourceopen' when remote playback is
    // disabled (WebKit). Harmless on Chrome (just hides the cast affordance).
    if (usingManagedMediaSource()) el.disableRemotePlayback = true;

    const ms = new Ctor();
    this.mediaSource = ms;
    this.objectUrl = URL.createObjectURL(ms);
    el.src = this.objectUrl;
    el.load();
    this.applyRate(); // load() reset playbackRate → default; re-assert the choice

    const abort = new AbortController();
    this.fetchAbort = abort;
    this.ensureHold();
    this.gap = {
      tracks,
      baseIndex: startIndex,
      sb: null,
      pending: [],
      appendingIndex: startIndex,
      streamDone: false,
      clipStarts: [0],
      clipDur: [],
      lastNotified: startIndex,
      abort,
      warmed: new Set(),
      stalled: false,
      bufferGoal: 0,
      padded: new Set(),
    };

    ms.addEventListener(
      "sourceopen",
      () => {
        let sb: SourceBuffer;
        try {
          sb = ms.addSourceBuffer(MIME);
        } catch (e) {
          this.cb?.onError(e);
          return;
        }
        // 'sequence' mode concatenates each appended clip right after the
        // previous one — no manual timestampOffset math, truly gapless.
        try {
          sb.mode = "sequence";
        } catch {
          // Some engines fix the mode; concatenation still works. Surface it so a
          // real incompatibility isn't hidden by the swallow.
          this.cb?.onModeUnsupported?.({ requested: "sequence", actual: sb.mode });
        }
        if (this.gap) this.gap.sb = sb;
        sb.addEventListener("updateend", this.pump);
        this.streamClip(startIndex);
      },
      { once: true }
    );
  }

  // Fetch one clip. Plain GET for content-addressed (?v=) URLs; POST with the
  // track's JSON body for refine-stream preview clips, which carry their spoken
  // text in the body so the preview route can synthesize a cache miss (a hash GET
  // can't reverse to text). The URL still carries a content-stable ?v= so the
  // warmed-set + in-order-append retry treat each paragraph distinctly.
  private clipFetch(track: QueueTrack, signal?: AbortSignal): Promise<Response> {
    const init: RequestInit = { signal };
    if (track.body != null) {
      init.method = "POST";
      init.body = track.body;
      init.headers = { "Content-Type": "application/json" };
    }
    return fetch(this.resolveUrl(track.url), init);
  }

  // Fire-and-forget warm of the next WARM_AHEAD clips so their in-order append
  // fetches hit a warm (server + browser HTTP) cache instead of cold synthesis.
  // Runs in parallel with the current clip's playback, keeping the buffer ahead.
  private warmAhead(fromQueueIndex: number): void {
    const g = this.gap;
    if (!g) return;
    for (let i = fromQueueIndex; i < fromQueueIndex + WARM_AHEAD && i < g.tracks.length; i++) {
      const track = g.tracks[i];
      if (g.warmed.has(track.url)) continue;
      g.warmed.add(track.url);
      this.clipFetch(track, g.abort?.signal)
        .then((r) => r.arrayBuffer())
        .catch(() => {
          /* best-effort; the in-order append will retry this URL */
        });
    }
  }

  // Fetch one clip and feed its bytes into the append pump.
  private streamClip(queueIndex: number): void {
    const g = this.gap;
    if (!g) return;
    g.appendingIndex = queueIndex;
    g.streamDone = false;
    // Pre-synthesize the clips after this one (parallel) before we serially
    // stream this one — so by the time the append reaches them they're cached.
    this.warmAhead(queueIndex + 1);
    const track = g.tracks[queueIndex];
    (async () => {
      try {
        const res = await this.clipFetch(track, g.abort!.signal);
        if (!res.ok || !res.body) throw new Error(`TTS fetch failed: ${res.status}`);
        // The server advertises this clip's EXACT length (any complete buffer —
        // cache hit or buffered synth). Trust it over the buffering estimate so the
        // per-clip duration + every sentence-seek target is right even while the
        // clip is still streaming in. Absent on a cold streamed miss → estimate.
        const durHeader = res.headers?.get?.("x-audio-duration");
        if (durHeader) {
          const d = parseFloat(durHeader);
          if (Number.isFinite(d) && d > 0) g.clipDur[queueIndex - g.baseIndex] = d;
        }
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length) {
            g.pending.push(value);
            this.pump();
          }
        }
        g.streamDone = true;
        this.pump();
      } catch (e) {
        // We aborted the fetch (teardown / stall) — expected, not an error.
        if ((e as { name?: string })?.name === "AbortError") return;
        // A transient network failure (offline blip, reset, mid-stream drop) is
        // ordinary mobile flakiness, not an actionable bug — surface it as a
        // breadcrumb instead of a captured exception (READER-APP-5). Genuine HTTP
        // failures throw our own Error above and still report via onError.
        if (isNetworkError(e)) {
          this.cb?.onNetworkError?.(e);
          return;
        }
        this.cb?.onError(e);
      }
    })();
  }

  // Single-in-flight append queue. When the current clip is fully appended, move
  // to the next clip (recording its timeline start) or end the stream.
  private pump = () => {
    const g = this.gap;
    if (!g || !g.sb || g.stalled) return;
    if (g.sb.updating) return;
    // The element has fatally errored — appending now throws InvalidStateError.
    if (this.el?.error) return;
    if (g.pending.length) {
      // Forward-buffer back-pressure: hold off appending once we're already
      // MAX_BUFFER_AHEAD seconds ahead of the playhead, so the single gapless
      // SourceBuffer never fills with unplayed audio and quota-throws with nothing
      // behind the playhead to evict (READER-APP-2). The chunk stays in `pending`
      // (at most one clip's worth, since we don't advance to the next clip until
      // this one drains) and onTime re-drives the pump as playback catches up.
      // Keep appending past MAX_BUFFER_AHEAD when a far seek needs the buffer to
      // reach `bufferGoal` (else back-pressure strands a >90s-ahead target — even
      // on a cache hit where the bytes are right here).
      if (this.bufferedAhead() > MAX_BUFFER_AHEAD && bufferedEnd(g.sb) >= g.bufferGoal) return;
      // Peek, don't shift: if appendBuffer throws we must NOT lose the chunk —
      // dropping a fragment corrupts the fMP4 byte stream and the element later
      // fails to decode (MEDIA_ERR_DECODE).
      const chunk = g.pending[0] as BufferSource;
      try {
        g.sb.appendBuffer(chunk);
        g.pending.shift(); // accepted — now remove it from the queue
      } catch (e) {
        if (isQuotaError(e)) {
          // SourceBuffer full. Free already-played audio and let the eviction's
          // updateend re-drive pump to retry the SAME chunk — recoverable, so
          // don't report. If nothing is safe to evict yet, stall cleanly (report
          // once) rather than spin or drop a chunk and corrupt the stream.
          if (this.evictBehindPlayhead()) return;
          g.stalled = true;
          g.abort?.abort();
          this.cb?.onError(e);
          return;
        }
        // Non-quota append failure: drop the offending chunk and report once so
        // the pump can make progress instead of looping on a bad fragment.
        g.pending.shift();
        this.cb?.onError(e);
      }
      return;
    }
    if (!g.streamDone) return;
    // Current clip fully buffered.
    const isLast = g.appendingIndex >= g.tracks.length - 1;
    if (!isLast) {
      // Inter-paragraph HOLD: queue ~1s of encoded silence after this clip's
      // samples, BEFORE the next clip's start is recorded — the pad lands inside
      // this clip's timeline interval, so clipStarts stay sample starts and every
      // seek/goTo target skips the pad by construction. onTime remaps the pad
      // region to the next clip at 0:00 (the announcement beat).
      if (this.holdBytes && !g.padded.has(g.appendingIndex)) {
        g.padded.add(g.appendingIndex);
        g.pending.push(this.holdBytes);
        this.pump(); // pending path appends it (updateend then re-drives us)
        return;
      }
      g.clipStarts.push(bufferedEnd(g.sb)); // start time of the next clip
      this.streamClip(g.appendingIndex + 1);
    } else if (this.mediaSource && this.mediaSource.readyState === "open") {
      try {
        this.mediaSource.endOfStream();
      } catch {
        /* already ended */
      }
    }
  };

  // Free space in a full SourceBuffer by removing the oldest already-played audio
  // (everything before currentTime - EVICT_MARGIN). 'sequence' mode keeps the
  // timeline timestamps of the REMAINING data unchanged, so clipStarts and the
  // per-clip time mapping stay valid. remove() is async: its updateend re-fires
  // pump, which retries the append. Returns true if a removal was started.
  private evictBehindPlayhead(): boolean {
    const g = this.gap;
    if (!g?.sb || !this.el) return false;
    let start: number;
    try {
      const b = g.sb.buffered;
      if (!b.length) return false;
      start = b.start(0);
    } catch {
      return false;
    }
    const end = this.el.currentTime - EVICT_MARGIN;
    if (!(end > start)) return false; // nothing safely behind the playhead yet
    try {
      g.sb.remove(start, end);
    } catch {
      return false;
    }
    this.cb?.onEvict?.({ start, end });
    return true;
  }

  // Seconds of buffered audio still ahead of the playhead (timeline end minus
  // currentTime). Drives forward-buffer back-pressure in pump(). Negative/zero
  // when the playhead has caught up to or passed the buffered end.
  private bufferedAhead(): number {
    const g = this.gap;
    if (!g?.sb || !this.el) return 0;
    return bufferedEnd(g.sb) - this.el.currentTime;
  }

  // Local clip index (0-based from baseIndex) the timeline playhead `t` sits in.
  private localClip(t: number): number {
    const g = this.gap!;
    let k = 0;
    for (let i = 0; i < g.clipStarts.length; i++) {
      if (g.clipStarts[i] <= t + 1e-4) k = i;
      else break;
    }
    return k;
  }

  // Duration of local clip `k`. Most authoritative: the server's EXACT length
  // (X-Audio-Duration), known the moment the clip's fetch begins — so the per-clip
  // duration is right even while the clip is still streaming in (this is what stops
  // sentence-seeks landing near the paragraph start). Else a KNOWN next boundary is
  // exact; else fall back to el.duration (last clip, endOfStream landed) or the live
  // buffered end. CRITICAL: never return NaN while there's buffered audio — a NaN/0
  // per-clip duration freezes the scrubber pointer at 0, breaks the time mapping,
  // and desyncs the highlight from playback even though the audio plays fine.
  private clipDuration(k: number): number {
    const g = this.gap!;
    const known = g.clipDur[k];
    if (known != null && known > 0) return known;
    const start = g.clipStarts[k];
    const next = g.clipStarts[k + 1];
    if (next != null) return next - start;
    // No known next boundary (true last clip, OR a non-last clip whose successor
    // isn't appended yet — the streaming frontier a far-paragraph seek creates).
    const total = this.el?.duration ?? NaN;
    if (Number.isFinite(total)) return Math.max(0, total - start);
    const buffered = g.sb ? bufferedEnd(g.sb) : NaN;
    return Number.isFinite(buffered) ? Math.max(0, buffered - start) : NaN;
  }

  // Whether clipDuration(k) is FINAL (a trustworthy length) vs a provisional live
  // `bufferedEnd` estimate that can still grow. Mirrors clipDuration's source
  // order: server header, a known next boundary, or el.duration after endOfStream
  // are final; the bufferedEnd fallback is NOT. A deferred sentence-seek waits for
  // this before landing so it can't resolve against a mid-stream plateau.
  private isClipDurationFinal(k: number): boolean {
    const g = this.gap!;
    if (g.clipDur[k] != null && g.clipDur[k] > 0) return true; // X-Audio-Duration
    if (g.clipStarts[k + 1] != null) return true; // next clip's start is known
    return Number.isFinite(this.el?.duration); // endOfStream landed the real total
  }

  private teardownSource(): void {
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    this.stopGoalDriver();
    this.gap = null;
    const hadSource = this.objectUrl != null || !!this.el?.src;
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.mediaSource = null;
    // Only reset the element if it actually had a source — avoids a spurious
    // load() (and the 'emptied' it fires) on a fresh element.
    if (hadSource && this.el) {
      try {
        this.el.removeAttribute("src");
        this.el.load();
      } catch {
        /* noop */
      }
    }
  }

  play(): void {
    this.el?.play().catch((e) => {
      // autoplay can reject (gesture/interrupt). Surface the reason for the freeze
      // investigation; the UI still reflects real state via the element's events.
      this.cb?.onPlayError?.(e);
    });
  }

  pause(): void {
    this.el?.pause();
  }

  setPlaybackRate(rate: number): void {
    this.rate = rate;
    this.applyRate();
  }

  // Re-assert the stored rate on the element. Sets `defaultPlaybackRate` too so it
  // survives the `load()` every clip transition triggers (spec resets
  // `playbackRate` to `defaultPlaybackRate` on load) — otherwise a new paragraph
  // would silently drop back to 1×. Called from setPlaybackRate + each clip load.
  private applyRate(): void {
    if (!this.el) return;
    try {
      this.el.defaultPlaybackRate = this.rate;
      this.el.playbackRate = this.rate;
    } catch {
      /* a browser may throw on an out-of-range rate — never break playback */
    }
  }

  seek(seconds: number): void {
    if (!this.el) return;
    // `seconds` is clip-relative (the scrubber shows per-clip time); map it back
    // onto the continuous timeline in gapless mode.
    let target = seconds;
    if (this.gap) {
      const start = this.gap.clipStarts[this.gap.lastNotified - this.gap.baseIndex] ?? 0;
      target = start + seconds;
    }
    try {
      this.el.currentTime = target;
    } catch {
      /* seeking before metadata is ready */
    }
    // Seeking forward into an unbuffered / back-pressured region DEADLOCKS the
    // gapless append pump: it's re-driven only by `timeupdate` (which stops when
    // the element stalls with no data) and `updateend` (which doesn't fire while a
    // chunk is held under back-pressure). Nothing un-sticks it → a frozen scrubber
    // AND a sentence-seek that never resumes. Re-drive the pump toward the new
    // playhead, and warm the clips around the target so the data actually arrives.
    if (this.gap) {
      const k = this.localClip(target);
      this.warmAhead(this.gap.baseIndex + k);
      this.pump();
    }
  }

  // Ask the pump to buffer up to `seconds` into the CURRENT clip even past the
  // MAX_BUFFER_AHEAD back-pressure cap — so a far sentence-seek target (beyond 90s
  // ahead of a parked playhead) can actually buffer instead of being stranded.
  // `seconds` is per-clip; 0 restores normal back-pressure. Re-drives the pump.
  setBufferGoal(seconds: number): void {
    const g = this.gap;
    if (!g) return;
    if (seconds <= 0) {
      g.bufferGoal = 0;
      this.stopGoalDriver();
      return;
    }
    const k = g.lastNotified - g.baseIndex;
    g.bufferGoal = (g.clipStarts[k] ?? 0) + seconds; // per-clip → timeline
    this.pump();
    // CRITICAL while PAUSED: a deferred sentence-seek pauses the element and waits
    // for the target to buffer, but the append pump is normally re-driven only by
    // `timeupdate` (dead while paused) and `updateend` (only fires DURING an append
    // — so once back-pressure makes pump() return without appending, the chain
    // dies). That stranded buffering at 0 for 60s on a paused far seek (the seg=45
    // `buf=0` timeout). While a goal is set, drive the pump on a timer regardless of
    // play state until the goal is reached / the stream ends / it stalls.
    this.startGoalDriver();
  }

  private goalTimer: ReturnType<typeof setInterval> | null = null;
  private startGoalDriver(): void {
    if (this.goalTimer != null || typeof setInterval !== "function") return;
    this.goalTimer = setInterval(() => {
      const g = this.gap;
      if (!g || g.stalled || g.bufferGoal <= 0) {
        this.stopGoalDriver();
        return;
      }
      // Reached the goal, or the whole stream is in — nothing left to drive.
      if (bufferedEnd(g.sb!) >= g.bufferGoal || (g.streamDone && g.appendingIndex >= g.tracks.length - 1 && !g.pending.length)) {
        this.stopGoalDriver();
        return;
      }
      this.pump();
    }, 250);
  }
  private stopGoalDriver(): void {
    if (this.goalTimer != null) {
      clearInterval(this.goalTimer);
      this.goalTimer = null;
    }
  }

  // Current per-clip playback time — the timeline playhead mapped back into the
  // current clip (gapless), or el.currentTime (native). Used to log where a seek
  // ACTUALLY landed vs the intended target (a clamp shows up as actual≪target).
  currentClipTime(): number {
    if (!this.el) return 0;
    if (this.gap) {
      const t = this.el.currentTime;
      const k = this.localClip(t);
      return Math.max(0, t - (this.gap.clipStarts[k] ?? 0));
    }
    return this.el.currentTime;
  }

  prefetch(url: string | null): void {
    this.prefetchAbort?.abort();
    this.prefetchAbort = null;
    if (!url) return;
    const ac = new AbortController();
    this.prefetchAbort = ac;
    // Warm the immutable ?v= URL in the browser HTTP cache for a fast swap —
    // the same (buffered) variant the native path will request.
    fetch(this.resolveUrl(url), { signal: ac.signal })
      .then((r) => r.arrayBuffer())
      .catch(() => {
        /* best-effort */
      });
  }

  destroy(): void {
    this.prefetchAbort?.abort();
    this.cancelFade();
    if (this.timePollId != null) clearInterval(this.timePollId);
    this.timePollId = null;
    this.teardownSource();
    const el = this.el;
    if (el) {
      el.removeEventListener("timeupdate", this.onTimeupdate);
      el.removeEventListener("durationchange", this.onTime);
      el.removeEventListener("seeking", this.onTime);
      el.removeEventListener("seeked", this.onTime);
      el.removeEventListener("waiting", this.onTime);
      el.removeEventListener("waiting", this.onStall);
      el.removeEventListener("stalled", this.onStall);
      el.removeEventListener("progress", this.onProgress);
      el.removeEventListener("ended", this.onEnded);
      el.removeEventListener("playing", this.onPlaying);
      el.removeEventListener("pause", this.onPaused);
      el.removeEventListener("error", this.onErr);
    }
    this.el = null;
    this.cb = null;
  }

  // --- Volume fade (sentence-seek "rendering" ease) ------------------------
  private fadeRaf: number | null = null;

  private cancelFade(): void {
    if (this.fadeRaf != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.fadeRaf);
    }
    this.fadeRaf = null;
  }

  fade(to: number, ms: number): void {
    const el = this.el;
    if (!el) return;
    this.cancelFade();
    const target = Math.min(1, Math.max(0, to));
    // Instant when no time given, or when rAF isn't available (SSR / unit env) —
    // so a test/SSR fade is a deterministic immediate set, never a dangling timer.
    if (ms <= 0 || typeof requestAnimationFrame !== "function" || typeof performance === "undefined") {
      el.volume = target;
      return;
    }
    const from = el.volume;
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      el.volume = from + (target - from) * p;
      if (p < 1) this.fadeRaf = requestAnimationFrame(step);
      else this.fadeRaf = null;
    };
    this.fadeRaf = requestAnimationFrame(step);
  }

  // Fade the volume to `to` only ONCE the element has finished seeking (the next
  // 'seeked'). A deferred sentence-seek mutes through the seek and calls this so
  // the brief pre-seek position (the gapless rebuild resets volume to 1) doesn't
  // leak a blip of the wrong audio before the playhead lands. `onLanded` reports
  // the actual per-clip time we settled at. A seek to the CURRENT position fires
  // no 'seeked', so a short fallback timer fades in regardless.
  fadeInAfterSeek(to: number, ms: number, onLanded?: (clipTime: number) => void): void {
    const el = this.el;
    if (!el) return;
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      el.removeEventListener("seeked", fire);
      this.fade(to, ms);
      onLanded?.(this.currentClipTime());
    };
    el.addEventListener("seeked", fire, { once: true });
    if (typeof setTimeout === "function") setTimeout(fire, 300);
  }
}

// A full-SourceBuffer append rejection. Match on the DOMException name (the legacy
// numeric code 22 isn't reliable across browsers). Per the MSE spec, appendBuffer
// throws QuotaExceededError ONLY for the buffer-full condition — InvalidStateError
// / TypeError cover every other failure, so this can't mask an unrelated error.
// CAVEAT: "QuotaExceededError" is a generic platform name (localStorage/IndexedDB
// throw it too); it's unambiguous here ONLY because the catch wraps a single
// appendBuffer() call. Keep that try block scoped to the append — don't add other
// work inside it, or the name match could start catching the wrong thing.
function isQuotaError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "QuotaExceededError";
}

// A fetch() rejection for a network failure (offline, DNS, connection reset, a
// mid-stream body interruption) is always a TypeError per the fetch spec —
// distinct from our own `new Error('TTS fetch failed: <status>')` thrown for an
// HTTP non-2xx, which stays a reported error. Lets streamClip downgrade transient
// network blips to a breadcrumb without masking real failures.
function isNetworkError(e: unknown): boolean {
  return e instanceof TypeError;
}

function bufferedEnd(sb: SourceBuffer): number {
  try {
    return sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0;
  } catch {
    return 0;
  }
}

export function createAudioEngine(opts?: { holdUrl?: string | null; holdSeconds?: number }): AudioEngine {
  return new Engine(gaplessSupported(), opts?.holdUrl ?? null, opts?.holdSeconds ?? 1.536);
}
