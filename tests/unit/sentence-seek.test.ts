import { describe, it, expect } from "vitest";
import {
  seekTargetSeconds,
  sentenceSnapSeconds,
  nearestSnap,
  nearestSnapIndex,
  snapIndexBiased,
  nearestSnapBiased,
  evalSeekResolve,
  INITIAL_SEEK_RESOLVE,
  type SeekResolveState,
  classifyScrubGesture,
} from "@/lib/sentence-seek";

describe("seekTargetSeconds", () => {
  // weights [3,1] → starts at fractions [0, 0.75].
  const weights = [3, 1];

  it("maps a sentence start fraction onto the clip's TRUE duration", () => {
    expect(seekTargetSeconds(weights, 0, 100)).toBe(0);
    expect(seekTargetSeconds(weights, 1, 100)).toBeCloseTo(75, 5);
  });

  // The headline accuracy guard in pure form: with the REAL duration the target
  // is the real sentence-start time; the bug was using a short buffering estimate
  // (here 2s) which collapses the target toward the paragraph start.
  it("uses the real duration, not a short buffering estimate", () => {
    expect(seekTargetSeconds(weights, 1, 140)).toBeCloseTo(105, 5); // real → 105s
    expect(seekTargetSeconds(weights, 1, 2)).toBeCloseTo(1.5, 5); // short est → 1.5s (wrong)
  });

  it("clamps the index into range", () => {
    expect(seekTargetSeconds(weights, 99, 100)).toBeCloseTo(75, 5);
    expect(seekTargetSeconds(weights, -1, 100)).toBe(0);
  });

  it("returns null for an unusable duration (defer the seek, don't jump to 0)", () => {
    expect(seekTargetSeconds(weights, 1, NaN)).toBeNull();
    expect(seekTargetSeconds(weights, 1, 0)).toBeNull();
    expect(seekTargetSeconds(weights, 1, -5)).toBeNull();
    expect(seekTargetSeconds(weights, 1, Infinity)).toBeNull();
  });

  it("never lands exactly on the clip end", () => {
    // A degenerate single-sentence paragraph at the very end still starts at 0.
    expect(seekTargetSeconds([1], 0, 50)).toBe(0);
  });
});

describe("sentenceSnapSeconds", () => {
  it("maps each sentence start fraction onto seconds (begins at 0)", () => {
    expect(sentenceSnapSeconds([3, 1], 100)).toEqual([0, 75]);
    expect(sentenceSnapSeconds([1, 1, 1, 1], 100)).toEqual([0, 25, 50, 75]);
  });
  it("empty for an unusable duration", () => {
    expect(sentenceSnapSeconds([3, 1], 0)).toEqual([]);
    expect(sentenceSnapSeconds([3, 1], NaN)).toEqual([]);
  });
});

describe("nearestSnap / nearestSnapIndex", () => {
  const snaps = [0, 25, 50, 75];
  it("snaps a free position to the nearest chapter stop", () => {
    expect(nearestSnap(snaps, 30)).toBe(25);
    expect(nearestSnap(snaps, 60)).toBe(50);
    expect(nearestSnap(snaps, 99)).toBe(75);
    expect(nearestSnapIndex(snaps, 30)).toBe(1);
    expect(nearestSnapIndex(snaps, 99)).toBe(3);
  });
  it("ties resolve to the lower index", () => {
    expect(nearestSnapIndex(snaps, 37.5)).toBe(1); // exactly between 25 and 50
  });
  it("no snaps → passthrough / -1", () => {
    expect(nearestSnap([], 42)).toBe(42);
    expect(nearestSnapIndex([], 42)).toBe(-1);
  });
});

describe("snapIndexBiased / nearestSnapBiased (asymmetric first interval)", () => {
  const snaps = [0, 40, 60, 80];

  it("default bias 0.5 reproduces nearestSnapIndex (incl. lower-index tie)", () => {
    for (const x of [-5, 0, 19.9, 20, 30, 49.9, 50, 70, 999]) {
      expect(snapIndexBiased(snaps, x)).toBe(nearestSnapIndex(snaps, x));
    }
  });

  it("first interval 75/25 favours seg0: the seg0↔seg1 boundary moves to 75% of the gap", () => {
    // gap [0,40], 0.75 → boundary at 30. ≤30 snaps to 0, >30 snaps to 1.
    expect(snapIndexBiased(snaps, 25, 0.75)).toBe(0);
    expect(snapIndexBiased(snaps, 30, 0.75)).toBe(0); // on the boundary → lower index
    expect(snapIndexBiased(snaps, 31, 0.75)).toBe(1);
    // 25 would snap to seg1 under the symmetric rule (midpoint 20) — the bias keeps it on seg0.
    expect(nearestSnapIndex(snaps, 25)).toBe(1);
    expect(snapIndexBiased(snaps, 25, 0.75)).toBe(0);
  });

  it("interior boundaries stay 50/50 under the first-interval bias", () => {
    // boundary between 40 and 60 is the midpoint 50 regardless of firstGapBias.
    expect(snapIndexBiased(snaps, 49.9, 0.75)).toBe(1);
    expect(snapIndexBiased(snaps, 51, 0.75)).toBe(2);
  });

  it("nearestSnapBiased returns the snapped seconds; empty/single handled", () => {
    expect(nearestSnapBiased(snaps, 25, 0.75)).toBe(0);
    expect(nearestSnapBiased([], 42, 0.75)).toBe(42);
    expect(snapIndexBiased([10], 999)).toBe(0);
    expect(snapIndexBiased([], 1)).toBe(-1);
  });
});

describe("evalSeekResolve", () => {
  // Drive the resolver across ticks the way the poll loop would.
  function run(ticks: { duration: number; buffered: number; now: number }[], durStableMs = 400) {
    let state: SeekResolveState = INITIAL_SEEK_RESOLVE;
    let resolvedAt = -1;
    ticks.forEach((t, i) => {
      const r = evalSeekResolve(state, { ...t, durStableMs });
      state = r.next;
      if (r.resolved && resolvedAt < 0) resolvedAt = i;
    });
    return { resolvedAt, state };
  }

  it("does NOT resolve while the duration is still GROWING (the play-from-0 trap)", () => {
    // A cold stream whose per-clip duration climbs every tick — buffered tracks it,
    // so `buffered >= duration` is trivially true, but resolving now would seek to
    // frac × a tiny duration ≈ the paragraph start. Must keep waiting.
    const { resolvedAt } = run([
      { duration: 2, buffered: 2, now: 0 },
      { duration: 20, buffered: 20, now: 120 },
      { duration: 60, buffered: 60, now: 240 },
      { duration: 110, buffered: 110, now: 360 },
    ]);
    expect(resolvedAt).toBe(-1);
  });

  it("resolves once the duration has STOPPED GROWING for durStableMs AND is fully buffered", () => {
    const { resolvedAt } = run([
      { duration: 100, buffered: 100, now: 0 }, // first steady tick → stableAt=0
      { duration: 100, buffered: 100, now: 200 }, // steady 200ms < 400 → wait
      { duration: 100, buffered: 100, now: 500 }, // steady 500ms ≥ 400 → resolve
    ]);
    expect(resolvedAt).toBe(2);
  });

  it("waits for FULL buffering even when the duration is steady", () => {
    const { resolvedAt } = run([
      { duration: 100, buffered: 50, now: 0 },
      { duration: 100, buffered: 50, now: 500 }, // steady long enough but only half buffered
      { duration: 100, buffered: 99.9, now: 900 }, // now within eps → resolve
    ]);
    expect(resolvedAt).toBe(2);
  });

  it("never resolves on a non-finite / zero duration", () => {
    expect(evalSeekResolve(INITIAL_SEEK_RESOLVE, { duration: NaN, buffered: 0, now: 0 }).resolved).toBe(
      false
    );
    expect(
      evalSeekResolve(INITIAL_SEEK_RESOLVE, { duration: Infinity, buffered: 10, now: 0 }).resolved
    ).toBe(false);
    expect(evalSeekResolve(INITIAL_SEEK_RESOLVE, { duration: 0, buffered: 0, now: 0 }).resolved).toBe(
      false
    );
  });

  it("restarts the stability clock if the duration jumps again after looking steady", () => {
    const { resolvedAt } = run([
      { duration: 100, buffered: 100, now: 0 }, // steady from 0
      { duration: 100, buffered: 100, now: 300 }, // 300ms < 400
      { duration: 140, buffered: 140, now: 350 }, // grew! restart → stableAt=350
      { duration: 140, buffered: 140, now: 600 }, // 250ms < 400 → wait
      { duration: 140, buffered: 140, now: 800 }, // 450ms ≥ 400 → resolve
    ]);
    expect(resolvedAt).toBe(4);
  });
});

describe("classifyScrubGesture", () => {
  // A bare grab (pointer down then up, the value never changed) is a TAP — the
  // user did not drag and the playhead stays put.
  it("classifies a bare grab (no drag samples, no movement) as a tap", () => {
    expect(classifyScrubGesture({ movedPct: 0, dragSamples: 0 })).toBe("tap");
  });

  // A click on the track far from the thumb: the browser jumps the thumb to the
  // tap point in ONE onChange. That is a TAP (seek-to-tapped-point), not a drag —
  // even though the thumb moved a long way.
  it("classifies a single click-to-jump (1 sample, large move) as a tap", () => {
    expect(classifyScrubGesture({ movedPct: 60, dragSamples: 1 })).toBe("tap");
  });

  // A deliberate drag sweeps the bar across multiple frames AND a meaningful
  // distance.
  it("classifies a multi-frame sweep over a meaningful distance as a drag", () => {
    expect(classifyScrubGesture({ movedPct: 40, dragSamples: 8 })).toBe("drag");
  });

  // A tiny wiggle that stays within a few percent is a TAP even with >1 sample.
  it("classifies a tiny multi-sample wiggle as a tap (below the move threshold)", () => {
    expect(classifyScrubGesture({ movedPct: 1.5, dragSamples: 3 })).toBe("tap");
  });

  it("honors custom thresholds", () => {
    // Lower the bar: 2 samples + 5% now counts as a drag.
    expect(
      classifyScrubGesture({ movedPct: 5, dragSamples: 2 }, { movePctThreshold: 4, minDragSamples: 2 })
    ).toBe("drag");
    // Raise minDragSamples: the same gesture is a tap.
    expect(
      classifyScrubGesture({ movedPct: 50, dragSamples: 2 }, { minDragSamples: 3 })
    ).toBe("tap");
  });

  it("requires BOTH enough samples and enough movement to be a drag", () => {
    // Enough movement, too few samples → tap.
    expect(classifyScrubGesture({ movedPct: 80, dragSamples: 1 })).toBe("tap");
    // Enough samples, too little movement → tap.
    expect(classifyScrubGesture({ movedPct: 2, dragSamples: 10 })).toBe("tap");
  });
});
