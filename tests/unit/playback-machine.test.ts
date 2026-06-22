import { describe, it, expect, vi } from "vitest";
import { createActor } from "xstate";
import { playbackMachine, CEILING_MS, type PlaybackSnapshot, type PlaybackEffects } from "@/lib/playback-machine";

function effects() {
  const calls: string[] = [];
  return {
    calls,
    switchTrack: vi.fn((seg, same) => calls.push(`switchTrack(${seg},${same})`)),
    fadeDownPause: vi.fn(() => calls.push("fadeDownPause")),
    setBufferGoalTo: vi.fn((s) => calls.push(`setBufferGoalTo(${s})`)),
    resetBufferGoal: vi.fn(() => calls.push("resetBufferGoal")),
    rebuild: vi.fn((seg, sent) => calls.push(`rebuild(${seg},${sent})`)),
    land: vi.fn((p) => calls.push(`land(${p.reason},seekTo=${p.seekTo},capped=${p.capped},est=${p.estimated})`)),
  };
}

// A live snapshot; override per case. Defaults = a not-yet-ready cross-paragraph seek.
function snap(o: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  return {
    now: 0, sameClip: false, activeSegment: null, durationFinal: false,
    duration: 100, buffered: 0, target: 50, certain: false, ...o,
  };
}

function start(eng: PlaybackEffects) {
  const a = createActor(playbackMachine, { input: { eng } });
  a.start();
  return a;
}
const TARGET = { seg: 3, sentence: 2, via: "tap" as const, resume: false };

describe("playbackMachine — immediate path", () => {
  it("same clip + final duration + certain + buffered → lands immediately (resolved), no track switch", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: { ...TARGET, seg: 1 }, snapshot: snap({ sameClip: true, activeSegment: 1, durationFinal: true, certain: true, buffered: 60, target: 50 }) });
    expect(a.getSnapshot().value).toBe("playing");
    expect(eng.land).toHaveBeenCalledTimes(1);
    expect(eng.land.mock.calls[0][0]).toMatchObject({ reason: "resolved", capped: false, estimated: false, seekTo: 50 });
    expect(eng.switchTrack).not.toHaveBeenCalled();
    expect(eng.fadeDownPause).not.toHaveBeenCalled();
  });

  it("immediate land seeks the EXACT target on a short fully-buffered clip (does NOT cap to buffered-eps)", () => {
    // Regression: a sub-second clip (buffered 0.51s) with a mid-clip target (0.25s).
    // target > buffered - BUF_EPS(0.3) = 0.21, so the deferred cap would pull it back to
    // 0.21 — short of the sentence window. The immediate path must seek the exact target.
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: { ...TARGET, seg: 1 }, snapshot: snap({ sameClip: true, activeSegment: 1, durationFinal: true, certain: true, buffered: 0.51, target: 0.25, duration: 0.51 }) });
    expect(a.getSnapshot().value).toBe("playing");
    expect(eng.land.mock.calls[0][0]).toMatchObject({ capped: false });
    expect(eng.land.mock.calls[0][0].seekTo).toBeCloseTo(0.25, 5);
  });

  it("NOT immediate when the start isn't certain → deferred (acquiring), even if buffered+final", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ sameClip: true, activeSegment: 3, durationFinal: true, certain: false, buffered: 60 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.land).not.toHaveBeenCalled();
    expect(eng.fadeDownPause).toHaveBeenCalled();
  });

  it("NOT immediate when duration isn't final (the 'played from 0' guard) → deferred", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ sameClip: true, activeSegment: 3, durationFinal: false, certain: true, buffered: 60 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
  });
});

describe("playbackMachine — deferred acquire", () => {
  it("switches track + fades down on entry for a cross-paragraph seek", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ sameClip: false, now: 1000 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.switchTrack).toHaveBeenCalledWith(3, false);
    expect(eng.fadeDownPause).toHaveBeenCalled();
  });

  it("waits (lifting the buffer goal) until the target is buffered + certain, then lands resolved", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 1000 }) });
    // track active, length final, but target not buffered yet → stays, lifts the goal.
    a.send({ type: "TICK", snapshot: snap({ now: 1200, activeSegment: 3, durationFinal: true, certain: true, buffered: 10, target: 50 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.setBufferGoalTo).toHaveBeenCalledWith(51); // target + 1
    expect(eng.land).not.toHaveBeenCalled();
    // now buffered past the target + certain → land.
    a.send({ type: "TICK", snapshot: snap({ now: 1400, activeSegment: 3, durationFinal: true, certain: true, buffered: 55, target: 50 }) });
    expect(a.getSnapshot().value).toBe("playing");
    expect(eng.land.mock.calls.at(-1)?.[0]).toMatchObject({ reason: "resolved", capped: false, seekTo: 50 });
    expect(eng.resetBufferGoal).toHaveBeenCalled(); // exit of acquiring
  });

  it("does NOT land while the start is uncertain even with the target buffered (audio gate)", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 0 }) });
    a.send({ type: "TICK", snapshot: snap({ now: 200, activeSegment: 3, durationFinal: true, certain: false, buffered: 55, target: 50 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.land).not.toHaveBeenCalled();
  });
});

describe("playbackMachine — wedge recovery + timeout", () => {
  it("rebuilds ONCE when the clip never buffers (stuck <1s > 4s), then doesn't repeat", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 0 }) });
    a.send({ type: "TICK", snapshot: snap({ now: 5000, activeSegment: 3, buffered: 0.2, target: 50 }) });
    expect(eng.rebuild).toHaveBeenCalledTimes(1);
    expect(a.getSnapshot().value).toBe("acquiring");
    a.send({ type: "TICK", snapshot: snap({ now: 11000, activeSegment: 3, buffered: 0.2, target: 50 }) });
    expect(eng.rebuild).toHaveBeenCalledTimes(1); // one-shot
  });

  it("lands on the estimate (timeout, capped) when the stream wedges unbuffered", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 0 }) });
    // buffered grows a bit (so the <1s recover doesn't fire), then stalls below target > 8s.
    a.send({ type: "TICK", snapshot: snap({ now: 500, activeSegment: 3, buffered: 20, target: 50, durationFinal: false }) });
    a.send({ type: "TICK", snapshot: snap({ now: 9000, activeSegment: 3, buffered: 20, target: 50, durationFinal: false, certain: true }) });
    expect(a.getSnapshot().value).toBe("playing");
    const p = eng.land.mock.calls.at(-1)?.[0];
    expect(p).toMatchObject({ reason: "timeout", capped: true, estimated: true });
    expect(p.seekTo).toBeCloseTo(19.7, 1); // reachable = buffered - 0.3
  });

  it("lands on timeout at the 65s ceiling even if the target track never becomes active", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 0 }) });
    // Track never activates + buffered stuck → the one-shot recover fires first (matches the
    // resolver: recover is checked before the track-active gate), still waiting.
    a.send({ type: "TICK", snapshot: snap({ now: 5000, activeSegment: null, buffered: 0 }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.rebuild).toHaveBeenCalledTimes(1);
    // Then the ceiling lands it on the estimate (recover is one-shot, so it doesn't repeat).
    a.send({ type: "TICK", snapshot: snap({ now: CEILING_MS + 1, activeSegment: null, buffered: 0 }) });
    expect(a.getSnapshot().value).toBe("playing");
    expect(eng.land.mock.calls.at(-1)?.[0]).toMatchObject({ reason: "timeout" });
  });
});

describe("playbackMachine — #130 recoverability + buffer-goal cleanup", () => {
  it("a NEW request mid-acquire resets the buffer goal (no leaked back-pressure) and re-acquires", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 0 }) });
    a.send({ type: "TICK", snapshot: snap({ now: 200, activeSegment: 3, buffered: 10, target: 50, durationFinal: true }) }); // lifts goal
    eng.calls.length = 0;
    a.send({ type: "REQUEST", target: { ...TARGET, seg: 7, sentence: 1 }, snapshot: snap({ now: 300, sameClip: false }) });
    expect(a.getSnapshot().value).toBe("acquiring");
    expect(eng.resetBufferGoal).toHaveBeenCalled(); // exit of the old acquiring — the iOS-drop guard
    expect(eng.switchTrack).toHaveBeenCalledWith(7, false);
  });

  it("REQUEST is honored from playing AND paused (a stuck player is always recoverable)", () => {
    const eng = effects();
    const a = start(eng);
    // get to playing via an immediate land
    a.send({ type: "REQUEST", target: { ...TARGET, seg: 1 }, snapshot: snap({ sameClip: true, activeSegment: 1, durationFinal: true, certain: true, buffered: 60 }) });
    expect(a.getSnapshot().value).toBe("playing");
    a.send({ type: "PAUSE" });
    expect(a.getSnapshot().value).toBe("paused");
    a.send({ type: "REQUEST", target: TARGET, snapshot: snap({ now: 1, sameClip: false }) });
    expect(a.getSnapshot().value).toBe("acquiring"); // recovered from paused
    a.send({ type: "TICK", snapshot: snap({ now: 2, activeSegment: 3, durationFinal: true, certain: true, buffered: 60, target: 50 }) });
    expect(a.getSnapshot().value).toBe("playing");
  });

  it("PAUSE/RESUME toggles without losing the machine", () => {
    const eng = effects();
    const a = start(eng);
    a.send({ type: "REQUEST", target: { ...TARGET, seg: 1 }, snapshot: snap({ sameClip: true, activeSegment: 1, durationFinal: true, certain: true, buffered: 60 }) });
    a.send({ type: "PAUSE" });
    a.send({ type: "RESUME" });
    expect(a.getSnapshot().value).toBe("playing");
  });
});
