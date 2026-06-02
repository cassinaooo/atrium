import type { QueueTrack } from "./snippet-audio";

// Imperative audio engine that drives ONE shared <audio> element. No React, so
// it's the seam between player state and the DOM/MSE and is unit-testable with a
// fake element. Audio is AAC-LC in fragmented MP4. Two strategies, one append
// path, chosen once at init:
//   - MSE family (Android Chrome's MediaSource, iOS 17.1+'s ManagedMediaSource):
//     fetch the track and append fragments to a SourceBuffer, so playback starts
//     progressively (~1s) and seeking works within buffered data.
//   - Native (older iOS / anything without MSE): plain `el.src`, which plays the
//     buffered+Range fMP4 the server hands native clients (`&buffered=1`).
// Either way, prefetch warms the immutable `?v=` URL in the browser HTTP cache.

export interface EngineCallbacks {
  onTime(currentTime: number, duration: number): void;
  onBuffered(end: number): void;
  onEnded(): void;
  onPlaying(): void;
  onPaused(): void;
  onError(err: unknown): void;
}

export interface AudioEngine {
  attach(el: HTMLAudioElement, cb: EngineCallbacks): void;
  load(track: QueueTrack): void;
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

class Engine implements AudioEngine {
  private el: HTMLAudioElement | null = null;
  private cb: EngineCallbacks | null = null;
  private readonly useMse: boolean;

  private mediaSource: MediaSource | null = null;
  private objectUrl: string | null = null;
  private fetchAbort: AbortController | null = null;
  private prefetchAbort: AbortController | null = null;

  constructor(useMse: boolean) {
    this.useMse = useMse;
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

  private onTime = () => this.el && this.cb?.onTime(this.el.currentTime, this.el.duration);
  private onProgress = () => {
    if (!this.el) return;
    try {
      const b = this.el.buffered;
      if (b.length) this.cb?.onBuffered(b.end(b.length - 1));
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

  load(track: QueueTrack): void {
    if (!this.el) return;
    this.teardownSource();
    if (this.useMse) this.loadMse(track.url);
    else {
      this.el.src = this.resolveUrl(track.url);
      this.el.load();
    }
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
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.mediaSource = null;
    if (this.el) {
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
    try {
      this.el.currentTime = seconds;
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

export function createAudioEngine(): AudioEngine {
  return new Engine(mseSupported());
}
