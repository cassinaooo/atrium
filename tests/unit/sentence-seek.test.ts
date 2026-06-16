import { describe, it, expect } from "vitest";
import { evalSeekResolve, type SeekStability } from "@/lib/sentence-seek";

const OPTS = { durStableMs: 400, timeoutMs: 12_000 };
const fresh = (): SeekStability => ({ lastDur: -1, stableAt: 0 });

// Drive a sequence of probes through evalSeekResolve, carrying the stability
// state forward (as the polling resolver does), and return the first tick that
// reports ready.
function run(
  ticks: Array<{ duration: number; buffered: number; onSeg: boolean; now: number }>,
  startedAt = 0
) {
  let stability = fresh();
  for (const probe of ticks) {
    const r = evalSeekResolve(probe, stability, startedAt, OPTS);
    stability = r.stability;
    if (r.ready) return { at: probe.now, timedOut: r.timedOut };
  }
  return null;
}

describe("evalSeekResolve", () => {
  it("does NOT resolve while the duration is still GROWING (the play-from-sentence-0 bug)", () => {
    // A streaming clip whose per-clip duration tracks bufferedEnd: duration and
    // buffered climb together, so buffered>=duration is trivially true — but the
    // duration isn't final yet, so resolving now would target ~frac*tinyDuration.
    const growing = run([
      { duration: 2, buffered: 2, onSeg: true, now: 0 },
      { duration: 4, buffered: 4, onSeg: true, now: 150 },
      { duration: 6, buffered: 6, onSeg: true, now: 300 },
      { duration: 8, buffered: 8, onSeg: true, now: 450 },
    ]);
    expect(growing).toBeNull(); // never stabilised -> never resolved
  });

  it("resolves once the duration STOPS GROWING (stable + fully buffered)", () => {
    const r = run([
      { duration: 6, buffered: 6, onSeg: true, now: 0 }, // grows...
      { duration: 8, buffered: 8, onSeg: true, now: 150 }, // last growth -> stableAt=150
      { duration: 8, buffered: 8, onSeg: true, now: 400 }, // stable 250ms — not yet
      { duration: 8, buffered: 8, onSeg: true, now: 560 }, // stable 410ms >= 400 -> ready
    ]);
    expect(r).toEqual({ at: 560, timedOut: false });
  });

  it("does not resolve until the clip is fully buffered, even if the duration is steady", () => {
    const r = run([
      { duration: 10, buffered: 3, onSeg: true, now: 0 },
      { duration: 10, buffered: 5, onSeg: true, now: 500 }, // steady but not buffered to the end
      { duration: 10, buffered: 9.9, onSeg: true, now: 1000 }, // buffered+0.2 >= 10 -> ready
    ]);
    expect(r).toEqual({ at: 1000, timedOut: false });
  });

  it("never resolves while we are not on the target clip (until the watchdog)", () => {
    const r = run([
      { duration: 8, buffered: 8, onSeg: false, now: 0 },
      { duration: 8, buffered: 8, onSeg: false, now: 600 },
    ]);
    expect(r).toBeNull();
  });

  it("watchdog force-resolves after the timeout regardless", () => {
    const r = run([
      { duration: 5, buffered: 1, onSeg: true, now: 0 },
      { duration: 5, buffered: 1, onSeg: true, now: 13_000 }, // > timeoutMs
    ]);
    expect(r).toEqual({ at: 13_000, timedOut: true });
  });

  it("ignores a NaN/Infinity duration (clip metadata not ready)", () => {
    const r = evalSeekResolve(
      { duration: Infinity, buffered: 99, onSeg: true, now: 100 },
      fresh(),
      0,
      OPTS
    );
    expect(r.ready).toBe(false);
    expect(r.stability.lastDur).toBe(-1);
  });
});
