import type { QueueTrack } from "./snippet-audio";

// Imperative audio engine that drives ONE shared <audio> element. No React, so
// it's the seam between player state and the DOM/MSE and is unit-testable with a
// fake element. Audio is AAC-LC in fragmented MP4. Three strategies, chosen once
// at init:
//   - GAPLESS MSE (Android/desktop Chrome's real MediaSource): ONE MediaSource +
//     ONE SourceBuffer in 'sequence' mode for the WHOLE queue. Every clip is
//     appended onto it, so playback never stops between clips. This is the fix
//     for the Android background-audio drop: with no silent gap, the page keeps
//     "playing audio" and Chrome never freezes it / drops audio focus. The engine
//     reports clip boundaries via onTrackChange so the UI index stays in sync.
//   - PER-CLIP MSE (iOS 17.1+'s ManagedMediaSource): the original behavior — a
//     fresh MediaSource per clip, advanced by the reducer's ENDED. Left UNCHANGED
//     so iOS is untouched (the bug is Android-only; iOS works today).
//   - Native (older iOS / anything without MSE): plain `el.src`, which plays the
//     buffered+Range fMP4 the server hands native clients (`&buffered=1`).
// In the two per-clip strategies, prefetch warms the next clip's immutable `?v=`
// URL in the browser HTTP cache (the gapless path instead appends the whole queue
// up front, so it needs no separate prefetch).

export interface EngineCallbacks {
  onTime(currentTime: number, duration: number): void;
  onBuffered(end: number): void;
  onEnded(): void;
  onPlaying(): void;
  onPaused(): void;
  onError(err: unknown): void;
  // Gapless only: the playhead crossed into queue clip `index`. Lets the provider
  // sync currentIndex (highlight + MiniPlayer title) without a reload.
  onTrackChange?(index: number): void;
}

export interface AudioEngine {
  // True when the gapless single-SourceBuffer strategy is active (real
  // MediaSource, not iOS ManagedMediaSource). The provider drives playback via
  // setQueue() in this mode and via load() otherwise.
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
  seek(seconds: number): void;
  prefetch(url: string | null): void;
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

// Gapless is the real-MediaSource path only. iOS ManagedMediaSource keeps the
// per-clip path (untouched), so this change can't regress iOS.
export function gaplessSupported(): boolean {
  return mseSupported() && !usingManagedMediaSource();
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
  lastNotified: number; // last queue index reported via onTrackChange
  abort: AbortController | null;
}

class Engine implements AudioEngine {
  private el: HTMLAudioElement | null = null;
  private cb: EngineCallbacks | null = null;
  private readonly useMse: boolean;
  readonly gapless: boolean;

  private mediaSource: MediaSource | null = null;
  private objectUrl: string | null = null;
  private fetchAbort: AbortController | null = null;
  private prefetchAbort: AbortController | null = null;
  private gap: GaplessState | null = null;

  constructor(useMse: boolean, gapless: boolean) {
    this.useMse = useMse;
    this.gapless = gapless;
  }

  attach(el: HTMLAudioElement, cb: EngineCallbacks): void {
    this.el = el;
    this.cb = cb;
    el.addEventListener("timeupdate", this.onTime);
    el.addEventListener("durationchange", this.onTime);
    el.addEventListener("progress", this.onProgress);
    el.addEventListener("ended", this.onEnded);
    el.addEventListener("playing", this.onPlaying);
    el.addEventListener("pause", this.onPaused);
    el.addEventListener("error", this.onErr);
  }

  private onTime = () => {
    if (!this.el) return;
    if (this.gap) {
      // Gapless plays one continuous timeline, but the UI expects PER-CLIP time
      // (so the scrubber/highlight match the current clip, exactly as before).
      // Map the timeline playhead back into the current clip and notify on a
      // boundary crossing (auto-advance or scrub).
      const t = this.el.currentTime;
      const k = this.localClip(t);
      const queueIndex = this.gap.baseIndex + k;
      if (queueIndex !== this.gap.lastNotified) {
        this.gap.lastNotified = queueIndex;
        this.cb?.onTrackChange?.(queueIndex);
      }
      const start = this.gap.clipStarts[k];
      this.cb?.onTime(Math.max(0, t - start), this.clipDuration(k));
      return;
    }
    this.cb?.onTime(this.el.currentTime, this.el.duration);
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
  private onEnded = () => this.cb?.onEnded();
  private onPlaying = () => this.cb?.onPlaying();
  private onPaused = () => this.cb?.onPaused();
  private onErr = () => this.el?.error && this.cb?.onError(this.el.error);

  // Native (non-MSE) clients request the buffered, Content-Length'd, Range-able
  // fMP4 the server hands them; MSE streams the fragmented one.
  private resolveUrl(url: string): string {
    if (this.useMse) return url;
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

  load(track: QueueTrack): void {
    if (!this.el) return;
    this.teardownSource();
    if (this.useMse) this.loadMse(track.url);
    else {
      this.el.src = this.resolveUrl(track.url);
      this.el.load();
    }
  }

  // --- Gapless strategy: one MediaSource + one 'sequence'-mode SourceBuffer,
  // every clip appended in order so the element never stops between clips. ---
  private loadGapless(tracks: QueueTrack[], startIndex: number): void {
    const el = this.el!;
    const Ctor = getMediaSourceCtor();
    if (!Ctor) {
      // Shouldn't happen (gapless implies a MediaSource), but stay safe.
      el.src = this.resolveUrl(tracks[startIndex].url);
      el.load();
      return;
    }
    this.teardownSource();

    const ms = new Ctor();
    this.mediaSource = ms;
    this.objectUrl = URL.createObjectURL(ms);
    el.src = this.objectUrl;
    el.load();

    const abort = new AbortController();
    this.fetchAbort = abort;
    this.gap = {
      tracks,
      baseIndex: startIndex,
      sb: null,
      pending: [],
      appendingIndex: startIndex,
      streamDone: false,
      clipStarts: [0],
      lastNotified: startIndex,
      abort,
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
          /* some engines fix the mode; concatenation still works */
        }
        if (this.gap) this.gap.sb = sb;
        sb.addEventListener("updateend", this.pump);
        this.streamClip(startIndex);
      },
      { once: true }
    );
  }

  // Fetch one clip and feed its bytes into the append pump.
  private streamClip(queueIndex: number): void {
    const g = this.gap;
    if (!g) return;
    g.appendingIndex = queueIndex;
    g.streamDone = false;
    const url = g.tracks[queueIndex].url;
    (async () => {
      try {
        const res = await fetch(url, { signal: g.abort!.signal });
        if (!res.ok || !res.body) throw new Error(`TTS fetch failed: ${res.status}`);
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
        if ((e as { name?: string })?.name !== "AbortError") this.cb?.onError(e);
      }
    })();
  }

  // Single-in-flight append queue. When the current clip is fully appended, move
  // to the next clip (recording its timeline start) or end the stream.
  private pump = () => {
    const g = this.gap;
    if (!g || !g.sb) return;
    if (g.sb.updating) return;
    if (g.pending.length) {
      try {
        g.sb.appendBuffer(g.pending.shift()! as BufferSource);
      } catch (e) {
        this.cb?.onError(e);
      }
      return;
    }
    if (!g.streamDone) return;
    // Current clip fully buffered.
    const isLast = g.appendingIndex >= g.tracks.length - 1;
    if (!isLast) {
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

  // Duration of local clip `k`: distance to the next boundary, or to the timeline
  // end for the last clip. NaN while the next boundary isn't appended yet.
  private clipDuration(k: number): number {
    const g = this.gap!;
    const start = g.clipStarts[k];
    const lastLocal = g.tracks.length - 1 - g.baseIndex;
    if (k >= lastLocal) {
      const total = this.el?.duration ?? NaN;
      return Number.isFinite(total) ? total - start : NaN;
    }
    const next = g.clipStarts[k + 1];
    return next != null ? next - start : NaN;
  }

  private loadMse(url: string): void {
    const el = this.el!;
    const Ctor = getMediaSourceCtor();
    if (!Ctor) {
      // Shouldn't happen (useMse was true), but fall back to native.
      el.src = this.resolveUrl(url);
      el.load();
      return;
    }
    // ManagedMediaSource only opens when remote playback is disabled (WebKit).
    // Harmless on Chrome (just hides the cast affordance for this audio).
    if (usingManagedMediaSource()) el.disableRemotePlayback = true;

    const ms = new Ctor();
    this.mediaSource = ms;
    this.objectUrl = URL.createObjectURL(ms);
    el.src = this.objectUrl;
    el.load();

    const ac = new AbortController();
    this.fetchAbort = ac;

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
        const pending: Uint8Array[] = [];
        let streamDone = false;
        // Single-in-flight append queue: never appendBuffer while updating.
        const pump = () => {
          if (sb.updating) return;
          if (pending.length) {
            try {
              sb.appendBuffer(pending.shift()! as BufferSource);
            } catch (e) {
              this.cb?.onError(e);
            }
            return;
          }
          if (streamDone && ms.readyState === "open") {
            try {
              ms.endOfStream();
            } catch {
              /* already ended */
            }
          }
        };
        sb.addEventListener("updateend", pump);

        (async () => {
          try {
            const res = await fetch(url, { signal: ac.signal });
            if (!res.ok || !res.body) throw new Error(`TTS fetch failed: ${res.status}`);
            const reader = res.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.length) {
                pending.push(value);
                pump();
              }
            }
            streamDone = true;
            pump();
          } catch (e) {
            if ((e as { name?: string })?.name !== "AbortError") this.cb?.onError(e);
          }
        })();
      },
      { once: true }
    );
  }

  private teardownSource(): void {
    this.fetchAbort?.abort();
    this.fetchAbort = null;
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
    this.el?.play().catch(() => {
      /* autoplay can reject (gesture/interrupt); the UI reflects real state via events */
    });
  }

  pause(): void {
    this.el?.pause();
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
    this.teardownSource();
    const el = this.el;
    if (el) {
      el.removeEventListener("timeupdate", this.onTime);
      el.removeEventListener("durationchange", this.onTime);
      el.removeEventListener("progress", this.onProgress);
      el.removeEventListener("ended", this.onEnded);
      el.removeEventListener("playing", this.onPlaying);
      el.removeEventListener("pause", this.onPaused);
      el.removeEventListener("error", this.onErr);
    }
    this.el = null;
    this.cb = null;
  }
}

function bufferedEnd(sb: SourceBuffer): number {
  try {
    return sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0;
  } catch {
    return 0;
  }
}

export function createAudioEngine(): AudioEngine {
  return new Engine(mseSupported(), gaplessSupported());
}
