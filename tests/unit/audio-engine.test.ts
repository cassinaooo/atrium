import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createAudioEngine, mseSupported } from "@/lib/audio-engine";

// jsdom has no MediaSource, so createAudioEngine() selects the Native strategy.
function fakeAudio() {
  const handlers: Record<string, Array<() => void>> = {};
  return {
    src: "",
    currentTime: 0,
    duration: 42,
    error: null as MediaError | null,
    buffered: { length: 1, end: () => 10 } as unknown as TimeRanges,
    addEventListener: (t: string, h: () => void) => {
      (handlers[t] ||= []).push(h);
    },
    removeEventListener: (t: string, h: () => void) => {
      handlers[t] = (handlers[t] || []).filter((x) => x !== h);
    },
    load: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    removeAttribute: vi.fn(),
    emit: (t: string) => (handlers[t] || []).forEach((h) => h()),
  };
}

const callbacks = () => ({
  onTime: vi.fn(),
  onBuffered: vi.fn(),
  onEnded: vi.fn(),
  onPlaying: vi.fn(),
  onPaused: vi.fn(),
  onError: vi.fn(),
});

describe("audio-engine (native strategy in jsdom)", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    vi.clearAllMocks();
  });

  it("mseSupported() is false in jsdom (no MediaSource)", () => {
    expect(mseSupported()).toBe(false);
  });

  it("load() points the element at the buffered track URL (native needs Content-Length, not a blob:)", () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.load({ id: "a", title: "A", url: "/api/snippets/a/tts?v=1" });
    // Native path requests the buffered (iOS-playable, Range-able) variant.
    expect(el.src).toBe("/api/snippets/a/tts?v=1&buffered=1");
    expect(el.load).toHaveBeenCalled();
  });

  it("play/pause/seek drive the element", () => {
    const el = fakeAudio();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, callbacks());
    engine.play();
    expect(el.play).toHaveBeenCalled();
    engine.pause();
    expect(el.pause).toHaveBeenCalled();
    engine.seek(7);
    expect(el.currentTime).toBe(7);
  });

  it("forwards element events to callbacks", () => {
    const el = fakeAudio();
    const cb = callbacks();
    const engine = createAudioEngine();
    engine.attach(el as unknown as HTMLAudioElement, cb);
    el.currentTime = 3;
    el.emit("timeupdate");
    expect(cb.onTime).toHaveBeenCalledWith(3, 42);
    el.emit("progress");
    expect(cb.onBuffered).toHaveBeenCalledWith(10);
    el.emit("ended");
    expect(cb.onEnded).toHaveBeenCalled();
    el.emit("playing");
    expect(cb.onPlaying).toHaveBeenCalled();
    el.emit("pause");
    expect(cb.onPaused).toHaveBeenCalled();
  });

  it("prefetch warms the URL via fetch; null is a no-op", () => {
    const fetchMock = vi.fn().mockResolvedValue({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
    global.fetch = fetchMock as unknown as typeof fetch;
    const engine = createAudioEngine();
    engine.attach(fakeAudio() as unknown as HTMLAudioElement, callbacks());
    engine.prefetch("/api/snippets/b/tts?v=2");
    // Native prefetch warms the same buffered variant the element will request.
    expect(fetchMock).toHaveBeenCalledWith("/api/snippets/b/tts?v=2&buffered=1", expect.anything());
    fetchMock.mockClear();
    engine.prefetch(null);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
