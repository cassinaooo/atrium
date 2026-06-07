import { describe, it, expect, vi } from "vitest";
import {
  wireMediaSession,
  setMediaSessionMetadata,
  setMediaSessionPlaybackState,
  setMediaSessionPositionState,
  type MediaSessionIntents,
} from "@/lib/media-session";

// The lock-screen / background controls are the user-visible proof that the
// player is wired for background playback. We can't invoke a real OS media-key
// from a unit test, but we CAN assert that every action handler is registered
// and that the registered callback dispatches the right intent — which is the
// part our code owns. (See reference-ci-audio-test-limits: real backgrounding
// isn't reproducible in CI, so we test the wiring, not the OS.)

// A fake navigator.mediaSession that records handlers + lets the test invoke
// them, mirroring how the browser would on a lock-screen button press.
function fakeNavigator() {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const ms = {
    metadata: null as MediaMetadata | null,
    playbackState: "none" as MediaSessionPlaybackState,
    setActionHandler: vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      handlers.set(action, handler);
    }),
    setPositionState: vi.fn(),
  };
  return {
    nav: { mediaSession: ms } as unknown as Navigator,
    ms,
    invoke: (action: MediaSessionAction, details?: Partial<MediaSessionActionDetails>) =>
      handlers.get(action)?.({ action, ...(details ?? {}) } as MediaSessionActionDetails),
  };
}

// Make MediaMetadata constructible in the node/jsdom test env.
class FakeMediaMetadata {
  title?: string;
  artist?: string;
  artwork?: unknown;
  constructor(init: { title?: string; artist?: string; artwork?: unknown }) {
    Object.assign(this, init);
  }
}
(globalThis as unknown as { MediaMetadata: unknown }).MediaMetadata = FakeMediaMetadata;

function intents(): MediaSessionIntents & Record<string, ReturnType<typeof vi.fn>> {
  return {
    play: vi.fn(),
    pause: vi.fn(),
    previousTrack: vi.fn(),
    nextTrack: vi.fn(),
    seekTo: vi.fn(),
  };
}

describe("media-session wiring", () => {
  it("registers play/pause/previoustrack/nexttrack/seekto handlers", () => {
    const { nav, ms } = fakeNavigator();
    wireMediaSession(nav, intents());
    const registered = ms.setActionHandler.mock.calls.map((c) => c[0]);
    expect(registered).toEqual(
      expect.arrayContaining(["play", "pause", "previoustrack", "nexttrack", "seekto"])
    );
  });

  it("each lock-screen button invokes the matching intent", () => {
    const { nav, invoke } = fakeNavigator();
    const i = intents();
    wireMediaSession(nav, i);

    invoke("play");
    expect(i.play).toHaveBeenCalledTimes(1);
    invoke("pause");
    expect(i.pause).toHaveBeenCalledTimes(1);
    invoke("nexttrack");
    expect(i.nextTrack).toHaveBeenCalledTimes(1);
    invoke("previoustrack");
    expect(i.previousTrack).toHaveBeenCalledTimes(1);
    invoke("seekto", { seekTime: 12.5 });
    expect(i.seekTo).toHaveBeenCalledWith(12.5);
  });

  it("cleanup unregisters every handler", () => {
    const { nav, ms } = fakeNavigator();
    const unwire = wireMediaSession(nav, intents());
    ms.setActionHandler.mockClear();
    unwire();
    const cleared = ms.setActionHandler.mock.calls;
    for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto"]) {
      expect(cleared).toContainEqual([action, null]);
    }
  });

  it("setMediaSessionMetadata reflects the current track title", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionMetadata(nav, { title: "Chapter One", artist: "Reader" });
    expect(ms.metadata).toBeTruthy();
    expect((ms.metadata as unknown as { title: string }).title).toBe("Chapter One");
  });

  it("setMediaSessionMetadata(null) clears it", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionMetadata(nav, { title: "x" });
    setMediaSessionMetadata(nav, null);
    expect(ms.metadata).toBeNull();
  });

  it("setMediaSessionPlaybackState maps the boolean to playing/paused", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionPlaybackState(nav, true);
    expect(ms.playbackState).toBe("playing");
    setMediaSessionPlaybackState(nav, false);
    expect(ms.playbackState).toBe("paused");
  });

  it("is a no-op (no throw) when mediaSession is unavailable", () => {
    const nav = {} as Navigator;
    expect(() => wireMediaSession(nav, intents())()).not.toThrow();
    expect(() => setMediaSessionMetadata(nav, { title: "x" })).not.toThrow();
    expect(() => setMediaSessionPlaybackState(nav, true)).not.toThrow();
  });
});

describe("setMediaSessionPositionState (lock-screen scrubber)", () => {
  it("forwards duration/position and defaults playbackRate to 1", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionPositionState(nav, { duration: 100, position: 30 });
    expect(ms.setPositionState).toHaveBeenCalledWith({ duration: 100, position: 30, playbackRate: 1 });
  });

  it("clamps position into [0, duration]", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionPositionState(nav, { duration: 100, position: 250 }); // past the end
    setMediaSessionPositionState(nav, { duration: 100, position: -5 }); // before the start
    expect(ms.setPositionState).toHaveBeenNthCalledWith(1, expect.objectContaining({ position: 100 }));
    expect(ms.setPositionState).toHaveBeenNthCalledWith(2, expect.objectContaining({ position: 0 }));
  });

  it("is a no-op for non-finite or non-positive duration (setPositionState would throw)", () => {
    const { nav, ms } = fakeNavigator();
    for (const duration of [NaN, Infinity, 0, -1]) {
      setMediaSessionPositionState(nav, { duration, position: 0 });
    }
    expect(ms.setPositionState).not.toHaveBeenCalled();
  });

  it("passes through a custom playbackRate", () => {
    const { nav, ms } = fakeNavigator();
    setMediaSessionPositionState(nav, { duration: 10, position: 1, playbackRate: 1.5 });
    expect(ms.setPositionState).toHaveBeenCalledWith({ duration: 10, position: 1, playbackRate: 1.5 });
  });

  it("no-op (no throw) when mediaSession is unavailable", () => {
    expect(() => setMediaSessionPositionState({} as Navigator, { duration: 10, position: 1 })).not.toThrow();
  });
});
