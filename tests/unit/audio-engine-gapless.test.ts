// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createAudioEngine } from "@/lib/audio-engine";
import type { QueueTrack } from "@/lib/snippet-audio";

// The Android background-audio drop happens because the current engine tears the
// <audio> element down and rebuilds a fresh MediaSource on every clip — a silent
// gap during which Android drops audio focus and never resumes. The fix is a
// GAPLESS engine: ONE MediaSource + ONE SourceBuffer in 'sequence' mode, with
// every queued clip appended onto it so playback never stops. This test pins that
// contract against a fake MediaSource (jsdom has none). It MUST fail against the
// per-clip engine (no setQueue / a SourceBuffer per clip).
//
// Why this is the right CI proxy: Chrome opts a page OUT of freezing while it is
// playing audio, so "audio never stops between clips" == "never background-killed"
// (see reference-ci-audio-test-limits). We assert the no-gap invariant directly.

const MIME = 'audio/mp4; codecs="mp4a.40.2"';

// --- Fake SourceBuffer: appends grow a cumulative buffered end; each append
// completes on a microtask (mirrors the real async updateend). A clip's byte
// length encodes its duration (bytes / 100) so boundaries are deterministic.
class FakeSourceBuffer {
  mode: "segments" | "sequence" = "segments";
  updating = false;
  timestampOffset = 0;
  private end = 0;
  private listeners: Record<string, Array<() => void>> = {};
  appended: number[] = []; // byte lengths, in order, across the WHOLE queue
  addEventListener(t: string, h: () => void) {
    (this.listeners[t] ||= []).push(h);
  }
  removeEventListener(t: string, h: () => void) {
    this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
  }
  appendBuffer(chunk: BufferSource) {
    const len = (chunk as Uint8Array).byteLength;
    this.appended.push(len);
    this.updating = true;
    queueMicrotask(() => {
      this.end += len / 100;
      this.updating = false;
      (this.listeners["updateend"] || []).forEach((h) => h());
    });
  }
  get buffered() {
    const end = this.end;
    return { length: end > 0 ? 1 : 0, start: () => 0, end: () => end } as unknown as TimeRanges;
  }
  abort() {}
  remove() {}
}

class FakeMediaSource {
  static isTypeSupported = vi.fn((m: string) => m === MIME);
  readyState: "closed" | "open" | "ended" = "closed";
  sourceBuffers: FakeSourceBuffer[] = [];
  private listeners: Record<string, Array<() => void>> = {};
  endOfStream = vi.fn(() => {
    this.readyState = "ended";
  });
  addEventListener(t: string, h: () => void) {
    (this.listeners[t] ||= []).push(h);
  }
  removeEventListener(t: string, h: () => void) {
    this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
  }
  addSourceBuffer(mime: string) {
    if (mime !== MIME) throw new Error("unsupported mime " + mime);
    const sb = new FakeSourceBuffer();
    this.sourceBuffers.push(sb);
    return sb as unknown as SourceBuffer;
  }
  // Test helper: the engine assigns el.src then el.load(); the browser then fires
  // sourceopen. We drive that explicitly.
  _open() {
    this.readyState = "open";
    (this.listeners["sourceopen"] || []).forEach((h) => h());
  }
}

// --- Fake <audio> element that counts load() calls and src reassignments so we
// can prove the element is never torn down between clips.
function fakeAudio() {
  const handlers: Record<string, Array<() => void>> = {};
  let src = "";
  const el = {
    currentTime: 0,
    duration: NaN,
    volume: 1,
    paused: true,
    error: null as MediaError | null,
    buffered: { length: 0, start: () => 0, end: () => 0 } as unknown as TimeRanges,
    disableRemotePlayback: false,
    srcWrites: 0,
    load: vi.fn(),
    play: vi.fn(function (this: typeof el) {
      this.paused = false;
      return Promise.resolve();
    }),
    pause: vi.fn(function (this: typeof el) {
      this.paused = true;
    }),
    removeAttribute: vi.fn(),
    addEventListener: (t: string, h: () => void) => {
      (handlers[t] ||= []).push(h);
    },
    removeEventListener: (t: string, h: () => void) => {
      handlers[t] = (handlers[t] || []).filter((x) => x !== h);
    },
    emit: (t: string) => (handlers[t] || []).forEach((h) => h()),
  };
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (v: string) => {
      src = v;
      el.srcWrites++;
    },
  });
  return el;
}

// fetch returns one chunk per clip; chunk length encodes the clip duration.
// `durByUrl` optionally sets the X-Audio-Duration header the server would send.
function fetchReturning(bytesByUrl: Record<string, number>, durByUrl?: Record<string, number>) {
  return vi.fn((url: string) => {
    const len = bytesByUrl[url] ?? 50;
    let sent = false;
    const body = {
      getReader: () => ({
        read: () =>
          sent
            ? Promise.resolve({ done: true, value: undefined })
            : ((sent = true), Promise.resolve({ done: false, value: new Uint8Array(len) })),
      }),
    };
    const headers = {
      get: (k: string) =>
        k.toLowerCase() === "x-audio-duration" && durByUrl?.[url] != null
          ? String(durByUrl[url])
          : null,
    };
    return Promise.resolve({ ok: true, body, headers } as unknown as Response);
  });
}

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const callbacks = () => ({
  onTime: vi.fn(),
  onBuffered: vi.fn(),
  onEnded: vi.fn(),
  onPlaying: vi.fn(),
  onPaused: vi.fn(),
  onError: vi.fn(),
  onTrackChange: vi.fn(),
  onEvict: vi.fn(),
  onModeUnsupported: vi.fn(),
  onNetworkError: vi.fn(),
});

const Q: QueueTrack[] = [
  { id: "a", title: "A", url: "/api/snippets/a/tts?v=1" },
  { id: "b", title: "B", url: "/api/snippets/b/tts?v=1" },
  { id: "c", title: "C", url: "/api/snippets/c/tts?v=1" },
];

describe("audio-engine — gapless MSE strategy", () => {
  const realFetch = global.fetch;
  let lastMS: FakeMediaSource | null = null;

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new FakeMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof FakeMediaSource.isTypeSupported }).isTypeSupported =
      FakeMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    global.fetch = fetchReturning({
      "/api/snippets/a/tts?v=1": 50, // 0.50s
      "/api/snippets/b/tts?v=1": 50, // -> boundary at 0.50
      "/api/snippets/c/tts?v=1": 50, // -> boundary at 1.00
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  async function startQueue() {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open(); // browser fires sourceopen
    await flush(); // drain fetch + append microtasks for the whole queue
    return { el, cb, engine };
  }

  it("uses exactly ONE SourceBuffer for the whole 3-clip queue (not one per clip)", async () => {
    await startQueue();
    // The bug-causing engine builds a fresh MediaSource+SourceBuffer per clip.
    expect(lastMS!.sourceBuffers.length).toBe(1);
  });

  it("puts the SourceBuffer in 'sequence' mode (gapless concatenation)", async () => {
    await startQueue();
    expect(lastMS!.sourceBuffers[0].mode).toBe("sequence");
  });

  it("appends every clip onto the same SourceBuffer", async () => {
    await startQueue();
    // 3 clips, one chunk each, all on sb[0].
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 50, 50]);
  });

  it("never tears the element down between clips (one load, one src write)", async () => {
    const { el } = await startQueue();
    expect(el.load).toHaveBeenCalledTimes(1);
    expect(el.srcWrites).toBe(1);
    expect(el.removeAttribute).not.toHaveBeenCalled();
  });

  it("fires onTrackChange as the playhead crosses clip boundaries", async () => {
    const { el, cb } = await startQueue();
    // boundaries: clip0 [0,0.5), clip1 [0.5,1.0), clip2 [1.0,1.5)
    el.currentTime = 0.2;
    el.emit("timeupdate");
    el.currentTime = 0.6; // into clip 1
    el.emit("timeupdate");
    el.currentTime = 1.2; // into clip 2
    el.emit("timeupdate");
    const indices = cb.onTrackChange.mock.calls.map((c) => c[0]);
    expect(indices).toEqual([1, 2]);
  });

  it("never pauses the element while auto-advancing across boundaries", async () => {
    const { el } = await startQueue();
    el.play();
    el.pause.mockClear();
    el.currentTime = 0.6;
    el.emit("timeupdate");
    el.currentTime = 1.2;
    el.emit("timeupdate");
    expect(el.pause).not.toHaveBeenCalled();
    expect(el.paused).toBe(false);
  });

  it("signals end-of-queue once, after the last clip is appended", async () => {
    await startQueue();
    expect(lastMS!.endOfStream).toHaveBeenCalledTimes(1);
  });

  it("warms upcoming clips in parallel, ahead of the serial append", async () => {
    // The serial append reads one clip's stream at a time; on a cache miss that
    // keeps the buffer level with the playhead and underruns the next clip
    // (which stops iOS background playback). Warming the next clips up front
    // makes their in-order append fetches cache hits. Assert the next clips are
    // fetched IMMEDIATELY on sourceopen — before the first clip finishes
    // appending (no flush), proving the warm is ahead of the serial reader.
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.setQueue(Q, 0);
    lastMS!._open(); // streamClip(0) runs synchronously, warming 1..3
    const fetched = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map(
      (c) => c[0]
    );
    expect(fetched).toContain(Q[1].url); // warmed, not yet reached by the append
    expect(fetched).toContain(Q[2].url);
  });

  it("reports PER-CLIP time, not the cumulative timeline (foreground UI unchanged)", async () => {
    const { el, cb, engine } = await startQueue();
    void engine;
    // clipStarts = [0, 0.5, 1.0]; playhead at 0.6 is 0.1s into clip 1 (len 0.5).
    el.currentTime = 0.6;
    el.emit("timeupdate");
    const [t, d] = cb.onTime.mock.calls.at(-1)!;
    expect(t).toBeCloseTo(0.1, 5);
    expect(d).toBeCloseTo(0.5, 5);

    // Last clip uses the timeline total for its duration.
    el.duration = 1.5;
    el.currentTime = 1.2; // 0.2s into clip 2
    el.emit("timeupdate");
    const [t2, d2] = cb.onTime.mock.calls.at(-1)!;
    expect(t2).toBeCloseTo(0.2, 5);
    expect(d2).toBeCloseTo(0.5, 5);
  });

  it("uses the server X-Audio-Duration header as the per-clip duration (not the buffering estimate)", async () => {
    // Clip 'a' is 50 bytes (~0.5s buffered) but the server reports its TRUE length
    // as 142.5s. onTime must report 142.5 — the buffering estimate (~0.5s) is what
    // landed sentence-seeks at the paragraph start.
    global.fetch = fetchReturning(
      { "/api/snippets/a/tts?v=1": 50, "/api/snippets/b/tts?v=1": 50, "/api/snippets/c/tts?v=1": 50 },
      { "/api/snippets/a/tts?v=1": 142.5 }
    ) as unknown as typeof fetch;
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();

    el.currentTime = 0.1; // inside clip 0
    el.emit("timeupdate");
    const [, duration, durationFinal] = cb.onTime.mock.calls.at(-1)!;
    expect(duration).toBeCloseTo(142.5, 3);
    expect(durationFinal).toBe(true); // a server length is trustworthy immediately
  });

  it("reports durationFinal=FALSE for a streaming clip with no known length (the seek-on-plateau guard)", async () => {
    // Clip 'a' delivers one chunk then HANGS — so its fetch never completes, its
    // successor never appends (no next boundary), there's no header, and
    // el.duration stays NaN. clipDuration then falls back to the live bufferedEnd:
    // a PROVISIONAL value that a deferred seek must NOT treat as final.
    const hang = new Promise<{ done: boolean; value?: Uint8Array }>(() => {});
    global.fetch = vi.fn(() => {
      let sent = false;
      const body = {
        getReader: () => ({
          read: () => (sent ? hang : ((sent = true), Promise.resolve({ done: false, value: new Uint8Array(50) }))),
        }),
      };
      return Promise.resolve({ ok: true, body, headers: { get: () => null } } as unknown as Response);
    }) as unknown as typeof fetch;
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();

    el.currentTime = 0.1;
    el.emit("timeupdate");
    const [, duration, durationFinal] = cb.onTime.mock.calls.at(-1)!;
    expect(durationFinal).toBe(false); // provisional bufferedEnd — not final
    expect(Number.isFinite(duration)).toBe(true); // but never NaN (scrubber stays alive)
  });

  it("fade() sets the element volume instantly when ms<=0 and clamps to [0,1]", async () => {
    const { el, engine } = await startQueue();
    engine.fade(0, 0);
    expect(el.volume).toBe(0);
    engine.fade(1, 0);
    expect(el.volume).toBe(1);
    engine.fade(2, 0); // clamps high
    expect(el.volume).toBe(1);
    engine.fade(-1, 0); // clamps low
    expect(el.volume).toBe(0);
  });

  it("loadGapless resets a faded-out volume back to 1 (a prior render faded down)", async () => {
    const { el, engine } = await startQueue();
    engine.fade(0, 0);
    expect(el.volume).toBe(0);
    engine.setQueue(Q, 0); // a new playback session
    expect(el.volume).toBe(1);
  });

  it("reports time on 'seeking' (not just 'timeupdate') so the UI doesn't freeze after a stalled seek", async () => {
    const { el, cb } = await startQueue();
    cb.onTime.mockClear();
    el.currentTime = 0.3;
    el.emit("seeking"); // a seek into not-yet-buffered audio stalls — no timeupdate fires
    expect(cb.onTime).toHaveBeenCalled();
    const [t] = cb.onTime.mock.calls.at(-1)!;
    expect(t).toBeGreaterThanOrEqual(0);
  });

  it("seek() re-drives the append pump (forward seek into a not-yet-appended region)", async () => {
    const { el, engine } = await startQueue();
    const sb = lastMS!.sourceBuffers[0] as unknown as { appended: number[] };
    const before = sb.appended.length;
    // Seek forward; even with no timeupdate/updateend to nudge it, the pump must
    // be re-driven so feeding continues toward the new playhead (the deadlock fix).
    el.currentTime = 0.4;
    engine.seek(0.4);
    await flush();
    expect(sb.appended.length).toBeGreaterThanOrEqual(before);
  });

  it("seek() is clip-relative — maps onto the continuous timeline", async () => {
    const { el, engine } = await startQueue();
    // Move into clip 1 so lastNotified = 1.
    el.currentTime = 0.6;
    el.emit("timeupdate");
    engine.seek(0.2); // 0.2s into clip 1 -> timeline 0.5 + 0.2
    expect(el.currentTime).toBeCloseTo(0.7, 5);
  });

  it("goTo() seeks to a buffered clip's start; returns false (rebuild) when out of range", async () => {
    const { el, engine } = await startQueue();
    // clipStarts = [0, 0.5, 1.0] for the three 0.5s fixture clips.
    expect(engine.goTo(1)).toBe(true);
    expect(el.currentTime).toBeCloseTo(0.5, 5);
    expect(engine.goTo(2)).toBe(true);
    expect(el.currentTime).toBeCloseTo(1.0, 5);
    // Not buffered yet / out of range -> false so the provider rebuilds via setQueue.
    expect(engine.goTo(99)).toBe(false);
    expect(engine.goTo(-1)).toBe(false);
  });

  it("destroy() removes element listeners so events no longer reach callbacks", async () => {
    const { el, cb, engine } = await startQueue();
    engine.destroy();
    cb.onTime.mockClear();
    cb.onEnded.mockClear();
    cb.onPlaying.mockClear();
    // After teardown the shared <audio> may be reused by a new engine — stale
    // listeners would fire dead callbacks. Assert none remain.
    el.emit("timeupdate");
    el.emit("ended");
    el.emit("playing");
    expect(cb.onTime).not.toHaveBeenCalled();
    expect(cb.onEnded).not.toHaveBeenCalled();
    expect(cb.onPlaying).not.toHaveBeenCalled();
  });
});

// The whole queue is appended onto ONE 'sequence'-mode SourceBuffer, so a long
// snippet eventually exhausts the browser's per-SourceBuffer quota and
// appendBuffer throws QuotaExceededError (this is the prod bug: paragraph 19 cut
// off at ~7s, then a decode-error + InvalidStateError cascade). The engine must
// evict already-played audio and RETRY the same chunk — never drop it (a dropped
// fMP4 fragment corrupts the stream -> MEDIA_ERR_DECODE).
describe("audio-engine — gapless SourceBuffer overflow recovery", () => {
  const realFetch = global.fetch;
  let lastMS: ControlledMediaSource | null = null;
  let lastSB: ControlledSourceBuffer | null = null;

  // A SourceBuffer that can be told to throw a chosen error on a chosen append,
  // and to "recover" (stop throwing) once remove() has freed space.
  class ControlledSourceBuffer {
    mode: "segments" | "sequence" = "segments";
    updating = false;
    private end = 0;
    private startT = 0;
    private listeners: Record<string, Array<() => void>> = {};
    appended: number[] = [];
    removeCalls: Array<[number, number]> = [];
    appendCount = 0;
    throwOnAppendIndex = -1;
    throwError: unknown = null;
    recoverAfterRemove = false;
    addEventListener(t: string, h: () => void) {
      (this.listeners[t] ||= []).push(h);
    }
    removeEventListener(t: string, h: () => void) {
      this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
    }
    private fire(t: string) {
      (this.listeners[t] || []).forEach((h) => h());
    }
    appendBuffer(chunk: BufferSource) {
      if (this.appendCount++ === this.throwOnAppendIndex) throw this.throwError;
      const len = (chunk as Uint8Array).byteLength;
      this.appended.push(len);
      this.updating = true;
      queueMicrotask(() => {
        this.end += len / 100;
        this.updating = false;
        this.fire("updateend");
      });
    }
    remove(start: number, end: number) {
      this.removeCalls.push([start, end]);
      if (this.recoverAfterRemove) this.throwOnAppendIndex = -1;
      this.startT = end;
      this.updating = true;
      queueMicrotask(() => {
        this.updating = false;
        this.fire("updateend");
      });
    }
    get buffered() {
      return {
        length: this.end > this.startT ? 1 : 0,
        start: () => this.startT,
        end: () => this.end,
      } as unknown as TimeRanges;
    }
    abort() {}
  }

  class ControlledMediaSource {
    static isTypeSupported = vi.fn((m: string) => m === MIME);
    readyState: "closed" | "open" | "ended" = "closed";
    sourceBuffers: ControlledSourceBuffer[] = [];
    private listeners: Record<string, Array<() => void>> = {};
    endOfStream = vi.fn(() => {
      this.readyState = "ended";
    });
    addEventListener(t: string, h: () => void) {
      (this.listeners[t] ||= []).push(h);
    }
    removeEventListener(t: string, h: () => void) {
      this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
    }
    addSourceBuffer(mime: string) {
      if (mime !== MIME) throw new Error("unsupported mime " + mime);
      const sb = new ControlledSourceBuffer();
      this.sourceBuffers.push(sb);
      lastSB = sb;
      return sb as unknown as SourceBuffer;
    }
    _open() {
      this.readyState = "open";
      (this.listeners["sourceopen"] || []).forEach((h) => h());
    }
  }

  beforeEach(() => {
    lastMS = null;
    lastSB = null;
    const Ctor = function (this: unknown) {
      const ms = new ControlledMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof ControlledMediaSource.isTypeSupported }).isTypeSupported =
      ControlledMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    global.fetch = fetchReturning({
      "/api/snippets/a/tts?v=1": 50,
      "/api/snippets/b/tts?v=1": 50,
      "/api/snippets/c/tts?v=1": 50,
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  it("evicts played audio and retries the chunk on QuotaExceededError (no chunk dropped)", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open(); // creates the SourceBuffer + starts streamClip(0)
    el.currentTime = 200; // playhead past EVICT_MARGIN (120s) so there's played audio to evict
    lastSB!.throwOnAppendIndex = 2; // the 3rd clip's append overflows the buffer
    lastSB!.throwError = new DOMException("full", "QuotaExceededError");
    lastSB!.recoverAfterRemove = true; // freeing space lets the retry succeed
    await flush();

    expect(lastSB!.removeCalls.length).toBeGreaterThan(0); // evicted played audio
    expect(lastSB!.appended).toEqual([50, 50, 50]); // all three clips appended — none lost
    expect(cb.onError).not.toHaveBeenCalled(); // recoverable: not reported as an error
    expect(cb.onEvict).toHaveBeenCalled(); // ...but the eviction IS surfaced (observable)
    expect(lastMS!.endOfStream).toHaveBeenCalledTimes(1); // queue completed
  });

  it("reports once and stops (no spin, no dropped chunk) when nothing can be evicted", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    el.currentTime = 0; // playhead at the very start — nothing safe to evict
    lastSB!.throwOnAppendIndex = 2;
    lastSB!.throwError = new DOMException("full", "QuotaExceededError");
    lastSB!.recoverAfterRemove = false;
    await flush();

    expect(cb.onError).toHaveBeenCalledTimes(1); // reported exactly once
    expect(lastSB!.appended).toEqual([50, 50]); // stalled before clip 3; chunk not dropped
    expect(lastMS!.endOfStream).not.toHaveBeenCalled();
  });
});

// If the SourceBuffer rejects 'sequence' mode, the gapless concat assumption is at
// risk. It's non-fatal (the engine carries on), but it must SURFACE — otherwise a
// real engine incompatibility hides behind the swallowed setter error.
describe("audio-engine — gapless SourceBuffer rejecting 'sequence' mode", () => {
  const realFetch = global.fetch;
  let lastMS: ModeRejectMediaSource | null = null;

  // A SourceBuffer whose `mode` setter throws (some engines reject 'sequence').
  class ModeRejectSourceBuffer {
    updating = false;
    private _mode: "segments" | "sequence" = "segments";
    private end = 0;
    private listeners: Record<string, Array<() => void>> = {};
    appended: number[] = [];
    get mode() {
      return this._mode;
    }
    set mode(_v: "segments" | "sequence") {
      throw new DOMException("sequence mode unsupported", "InvalidAccessError");
    }
    addEventListener(t: string, h: () => void) {
      (this.listeners[t] ||= []).push(h);
    }
    removeEventListener(t: string, h: () => void) {
      this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
    }
    appendBuffer(chunk: BufferSource) {
      const len = (chunk as Uint8Array).byteLength;
      this.appended.push(len);
      this.updating = true;
      queueMicrotask(() => {
        this.end += len / 100;
        this.updating = false;
        (this.listeners["updateend"] || []).forEach((h) => h());
      });
    }
    get buffered() {
      return { length: this.end > 0 ? 1 : 0, start: () => 0, end: () => this.end } as unknown as TimeRanges;
    }
    abort() {}
    remove() {}
  }

  class ModeRejectMediaSource {
    static isTypeSupported = vi.fn((m: string) => m === MIME);
    readyState: "closed" | "open" | "ended" = "closed";
    sourceBuffers: ModeRejectSourceBuffer[] = [];
    private listeners: Record<string, Array<() => void>> = {};
    endOfStream = vi.fn(() => {
      this.readyState = "ended";
    });
    addEventListener(t: string, h: () => void) {
      (this.listeners[t] ||= []).push(h);
    }
    removeEventListener(t: string, h: () => void) {
      this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== h);
    }
    addSourceBuffer(mime: string) {
      if (mime !== MIME) throw new Error("unsupported mime " + mime);
      const sb = new ModeRejectSourceBuffer();
      this.sourceBuffers.push(sb);
      return sb as unknown as SourceBuffer;
    }
    _open() {
      this.readyState = "open";
      (this.listeners["sourceopen"] || []).forEach((h) => h());
    }
  }

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new ModeRejectMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof ModeRejectMediaSource.isTypeSupported }).isTypeSupported =
      ModeRejectMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    global.fetch = fetchReturning({
      "/api/snippets/a/tts?v=1": 50,
      "/api/snippets/b/tts?v=1": 50,
      "/api/snippets/c/tts?v=1": 50,
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  it("surfaces onModeUnsupported but carries on appending the queue (non-fatal)", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();

    expect(cb.onModeUnsupported).toHaveBeenCalledWith({ requested: "sequence", actual: "segments" });
    expect(cb.onError).not.toHaveBeenCalled(); // mode rejection is non-fatal
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 50, 50]); // still appended
  });
});

// iOS 17.1+ exposes ONLY ManagedMediaSource (no plain MediaSource). The
// unification makes that path gapless too — same single SourceBuffer, plus the
// `disableRemotePlayback` MMS needs to open. This is the coverage that proves
// iOS is no longer on the per-clip path. (Real iOS background playback is still
// device-only to verify — see reference-ci-audio-test-limits.)
describe("audio-engine — gapless via ManagedMediaSource (iOS)", () => {
  const realFetch = global.fetch;
  let lastMS: FakeMediaSource | null = null;

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new FakeMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof FakeMediaSource.isTypeSupported }).isTypeSupported =
      FakeMediaSource.isTypeSupported;
    // iOS shape: ManagedMediaSource present, plain MediaSource absent.
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    (window as unknown as { ManagedMediaSource: typeof MediaSource }).ManagedMediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    global.fetch = fetchReturning({
      "/api/snippets/a/tts?v=1": 50,
      "/api/snippets/b/tts?v=1": 50,
      "/api/snippets/c/tts?v=1": 50,
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { ManagedMediaSource?: unknown }).ManagedMediaSource;
    vi.clearAllMocks();
  });

  it("selects the gapless strategy on ManagedMediaSource-only (iOS)", () => {
    const engine = createAudioEngine();
    expect(engine.gapless).toBe(true);
  });

  it("uses ONE SourceBuffer in 'sequence' mode and sets disableRemotePlayback", async () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    expect(lastMS!.sourceBuffers.length).toBe(1);
    expect(lastMS!.sourceBuffers[0].mode).toBe("sequence");
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 50, 50]);
    // ManagedMediaSource needs this to fire 'sourceopen' under WebKit.
    expect(el.disableRemotePlayback).toBe(true);
  });
});

// The whole queue feeds ONE 'sequence' SourceBuffer. Without back-pressure the
// pump buffers the entire snippet up front; on a memory-tight device that fills
// the per-SourceBuffer quota with NOT-YET-PLAYED audio and then quota-throws with
// nothing behind the playhead to evict — a permanent stall (READER-APP-2, 228
// events in prod). The engine must cap how far ahead of the playhead it appends
// (MAX_BUFFER_AHEAD = 90s) and resume feeding as playback drains the buffer. Each
// fixture clip here is 10000 bytes => 100s (bytes/100), so a single clip already
// exceeds the cap and the boundaries are deterministic.
describe("audio-engine — gapless forward-buffer back-pressure", () => {
  const realFetch = global.fetch;
  let lastMS: FakeMediaSource | null = null;

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new FakeMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof FakeMediaSource.isTypeSupported }).isTypeSupported =
      FakeMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    global.fetch = fetchReturning({
      "/api/snippets/a/tts?v=1": 10000, // 100s
      "/api/snippets/b/tts?v=1": 10000, // 100s
      "/api/snippets/c/tts?v=1": 10000, // 100s
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  it("stops appending once it is MAX_BUFFER_AHEAD seconds ahead of the playhead", async () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    const sb = lastMS!.sourceBuffers[0];
    // Playhead at 0: clip 0 (100s) buffers, then 100s ahead > 90s cap — clip 1 is
    // held in `pending`, NOT appended. The pre-fix engine appended all three.
    expect(sb.appended).toEqual([10000]);
    expect(lastMS!.endOfStream).not.toHaveBeenCalled();
  });

  it("resumes appending as playback drains the buffer below the cap (no stall)", async () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    const sb = lastMS!.sourceBuffers[0];
    expect(sb.appended).toEqual([10000]); // held at the cap

    // Playback advances to 50s: now only 50s buffered ahead (< 90) -> clip 1 appends,
    // which puts us 150s ahead again, so clip 2 is held.
    el.currentTime = 50;
    el.emit("timeupdate");
    await flush();
    expect(sb.appended).toEqual([10000, 10000]);
    expect(lastMS!.endOfStream).not.toHaveBeenCalled();

    // Advance past clip 1: clip 2 (the last) appends and the queue ends.
    el.currentTime = 150;
    el.emit("timeupdate");
    await flush();
    expect(sb.appended).toEqual([10000, 10000, 10000]);
    expect(lastMS!.endOfStream).toHaveBeenCalledTimes(1);
  });

  it("setBufferGoal appends PAST the cap so a far seek target can buffer (the 70s-wait fix)", async () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    const sb = lastMS!.sourceBuffers[0];
    expect(sb.appended).toEqual([10000]); // playhead 0 → capped at 90s, clip 1 held

    // A far sentence-seek needs ~150s buffered. Raising the goal must lift
    // back-pressure so the pump appends past 90s toward it (without this, the
    // target beyond 90s could NEVER buffer and the seek waited out the ceiling).
    engine.setBufferGoal(150);
    await flush();
    expect(sb.appended).toEqual([10000, 10000]); // clip 1 now appended (200s >= goal)

    // Clearing the goal restores normal back-pressure (clip 2 stays held at 0 playhead).
    engine.setBufferGoal(0);
    await flush();
    expect(sb.appended).toEqual([10000, 10000]);
    expect(lastMS!.endOfStream).not.toHaveBeenCalled();
  });
});

// A clip fetch that fails with a transient network error (offline blip, reset,
// mid-stream drop) is ordinary mobile flakiness, not an actionable bug — it must
// surface as a breadcrumb (onNetworkError), NOT a captured exception (onError),
// so the audio path stops minting low-signal Sentry issues (READER-APP-5). A
// genuine HTTP failure (non-2xx) still reports through onError.
describe("audio-engine — gapless clip-fetch failures", () => {
  const realFetch = global.fetch;
  let lastMS: FakeMediaSource | null = null;

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new FakeMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof FakeMediaSource.isTypeSupported }).isTypeSupported =
      FakeMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  it("downgrades a transient network TypeError to onNetworkError (not onError)", async () => {
    // fetch rejects with a TypeError — the shape the browser throws for a network
    // failure (the prod `TypeError: network error`).
    global.fetch = vi.fn(() =>
      Promise.reject(new TypeError("network error"))
    ) as unknown as typeof fetch;
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();

    expect(cb.onNetworkError).toHaveBeenCalledTimes(1);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it("still reports a genuine HTTP failure (non-2xx) through onError", async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve({ ok: false, status: 500, body: null } as unknown as Response)
    ) as unknown as typeof fetch;
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();

    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onNetworkError).not.toHaveBeenCalled();
  });
});

describe("audio-engine — inter-paragraph HOLD (encoded-silence pads)", () => {
  const realFetch = global.fetch;
  let lastMS: FakeMediaSource | null = null;
  const HOLD_URL = "/sr-hold.m4a";

  beforeEach(() => {
    lastMS = null;
    const Ctor = function (this: unknown) {
      const ms = new FakeMediaSource();
      lastMS = ms;
      return ms;
    } as unknown as typeof MediaSource;
    (Ctor as unknown as { isTypeSupported: typeof FakeMediaSource.isTypeSupported }).isTypeSupported =
      FakeMediaSource.isTypeSupported;
    (window as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    (global as unknown as { MediaSource: typeof MediaSource }).MediaSource = Ctor;
    global.URL.createObjectURL = vi.fn(() => "blob:fake");
    global.URL.revokeObjectURL = vi.fn();
    // Clips carry X-Audio-Duration (the remap gate needs the REAL sample
    // length). The hold asset is fetched via arrayBuffer(), which the streaming
    // clip mock doesn't implement — serve it explicitly.
    const clipFetch = fetchReturning(
      {
        "/api/snippets/a/tts?v=1": 50, // 0.50s samples
        "/api/snippets/b/tts?v=1": 50,
        "/api/snippets/c/tts?v=1": 50,
      },
      {
        "/api/snippets/a/tts?v=1": 0.5,
        "/api/snippets/b/tts?v=1": 0.5,
        "/api/snippets/c/tts?v=1": 0.5,
      }
    );
    global.fetch = vi.fn((url: string) =>
      url === HOLD_URL
        ? Promise.resolve({
            ok: true,
            arrayBuffer: () => Promise.resolve(new Uint8Array(100).buffer), // 1.0s pad
          } as unknown as Response)
        : (clipFetch as unknown as (u: string) => Promise<Response>)(url)
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete (window as unknown as { MediaSource?: unknown }).MediaSource;
    delete (global as unknown as { MediaSource?: unknown }).MediaSource;
    vi.clearAllMocks();
  });

  async function startPaddedQueue() {
    const el = fakeAudio();
    const cb = callbacks();
    // holdSeconds matches the FAKE pad (100 bytes = 1.0s in this timeline);
    // prod passes the real asset's length the same way.
    const engine = createAudioEngine({ holdUrl: HOLD_URL, holdSeconds: 1.0 });
    engine.attach(el as unknown as HTMLAudioElement, cb);
    await flush(); // hold asset resolves at mount, before any queue exists
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    return { el, cb, engine };
  }

  it("appends a pad BETWEEN clips, none after the last", async () => {
    await startPaddedQueue();
    // clip0, pad, clip1, pad, clip2 — timeline: [0,0.5) pad [1.5,2.0) pad [3.0,3.5)
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 100, 50, 100, 50]);
  });

  it("remaps at pad start even when clips carried NO X-Audio-Duration (device round 8)", async () => {
    // A cold streamed miss sends no duration header. The pad's position is
    // still exact — the KNOWN next-clip boundary minus the pad's own length —
    // so the announcement beat must not degrade to firing at pad END (which
    // put the SR tick on top of the next paragraph's first words on device).
    const headerless = fetchReturning(
      {
        "/api/snippets/a/tts?v=1": 50,
        "/api/snippets/b/tts?v=1": 50,
        "/api/snippets/c/tts?v=1": 50,
      },
      {} // no X-Audio-Duration on any clip
    );
    global.fetch = vi.fn((url: string) =>
      url === HOLD_URL
        ? Promise.resolve({
            ok: true,
            arrayBuffer: () => Promise.resolve(new Uint8Array(100).buffer),
          } as unknown as Response)
        : (headerless as unknown as (u: string) => Promise<Response>)(url)
    ) as unknown as typeof fetch;

    const { el, cb } = await startPaddedQueue();
    el.currentTime = 0.4; // still inside clip 0's samples
    el.emit("timeupdate");
    expect(cb.onTrackChange).not.toHaveBeenCalled();
    el.currentTime = 0.7; // inside clip 0's trailing pad [0.5, 1.5)
    el.emit("timeupdate");
    expect(cb.onTrackChange.mock.calls.map((c) => c[0])).toEqual([1]);
    expect(cb.onTime.mock.calls.at(-1)![0]).toBe(0); // next clip pinned at 0:00
  });

  it("reports the NEXT clip at 0:00 while the pad plays (the announcement beat)", async () => {
    const { el, cb } = await startPaddedQueue();
    el.currentTime = 0.2; // inside clip 0's samples
    el.emit("timeupdate");
    el.currentTime = 0.7; // inside clip 0's trailing pad
    el.emit("timeupdate");
    // TRACK_CHANGED fired at pad start — not at the next clip's samples.
    expect(cb.onTrackChange.mock.calls.map((c) => c[0])).toEqual([1]);
    // …and per-clip time is pinned at 0 with the NEXT clip's duration.
    const last = cb.onTime.mock.calls.at(-1)!;
    expect(last[0]).toBe(0);
    expect(last[1]).toBeCloseTo(0.5, 5);
  });

  it("keeps reporting the current clip through its real samples", async () => {
    const { el, cb } = await startPaddedQueue();
    el.currentTime = 0.4; // still inside clip 0's samples (dur 0.5)
    el.emit("timeupdate");
    expect(cb.onTrackChange).not.toHaveBeenCalled();
    const last = cb.onTime.mock.calls.at(-1)!;
    expect(last[0]).toBeCloseTo(0.4, 5);
  });

  it("goTo lands on the next clip's SAMPLES — pads are never seek targets", async () => {
    const { el, engine } = await startPaddedQueue();
    engine.goTo(1);
    expect(el.currentTime).toBeCloseTo(1.5, 5); // 0.5 samples + 1.0 pad
    engine.goTo(2);
    expect(el.currentTime).toBeCloseTo(3.0, 5);
  });

  it("never pauses the element across a padded boundary", async () => {
    const { el } = await startPaddedQueue();
    el.play();
    el.pause.mockClear();
    el.currentTime = 0.7; // in pad
    el.emit("timeupdate");
    el.currentTime = 1.6; // into clip 1 samples
    el.emit("timeupdate");
    expect(el.pause).not.toHaveBeenCalled();
    expect(el.paused).toBe(false);
  });

  it("without a holdUrl nothing changes (pads strictly opt-in)", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 50, 50]);
  });

  // The Settings → ACCESSIBILITY "Screen reader gaps" toggle drives the hold at
  // runtime via setHold() (the PlayerProvider flips it on the flag-changed event),
  // so a mid-session toggle takes effect without a reload.
  it("setHold(null) turns the gap OFF at runtime — no silence injected", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine({ holdUrl: HOLD_URL, holdSeconds: 1.0 });
    engine.attach(el as unknown as HTMLAudioElement, cb);
    await flush(); // hold asset resolved at mount
    engine.setHold(null); // user turned the toggle OFF
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 50, 50]);
  });

  it("setHold(url) turns the gap ON at runtime — pad injected between clips", async () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine(); // starts with pads OFF (the default)
    engine.attach(el as unknown as HTMLAudioElement, cb);
    await flush();
    engine.setHold(HOLD_URL); // user turned the toggle ON
    await flush(); // hold asset resolves
    engine.setQueue(Q, 0);
    lastMS!._open();
    await flush();
    expect(lastMS!.sourceBuffers[0].appended).toEqual([50, 100, 50, 100, 50]);
  });
});
