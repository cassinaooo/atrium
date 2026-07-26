import { describe, it, expect } from "vitest";
import { followTarget, easeStep, effectiveDuration, followSettleMs, FOLLOW_TAU_MS } from "@/lib/smooth-follow";

describe("followTarget", () => {
  it("interpolates between the active and next sentence tops, then subtracts the anchor", () => {
    expect(
      followTarget({ activeTop: 1000, nextTop: 1200, fraction: 0.5, anchorPx: 300 })
    ).toBe(800); // lerp(1000,1200,0.5)=1100; 1100-300=800
  });

  it("falls back to the active top when there is no next sentence", () => {
    expect(
      followTarget({ activeTop: 1000, nextTop: null, fraction: 0.9, anchorPx: 300 })
    ).toBe(700);
  });

  it("clamps the fraction to [0,1]", () => {
    expect(
      followTarget({ activeTop: 1000, nextTop: 2000, fraction: 1.5, anchorPx: 0 })
    ).toBe(2000);
    expect(
      followTarget({ activeTop: 1000, nextTop: 2000, fraction: -1, anchorPx: 0 })
    ).toBe(1000);
  });
});

describe("easeStep", () => {
  it("moves a fixed exponential fraction toward the target in one step", () => {
    // dt == tau -> 1 - e^-1 ~= 0.6321 of the way there
    expect(easeStep(0, 100, 16, 16)).toBeCloseTo(63.21, 1);
  });

  it("converges toward the target over repeated steps", () => {
    let cur = 0;
    for (let i = 0; i < 200; i++) cur = easeStep(cur, 500, 16, 120);
    expect(cur).toBeCloseTo(500, 1);
  });

  it("is a no-op when dt <= 0", () => {
    expect(easeStep(42, 100, 0, 120)).toBe(42);
    expect(easeStep(42, 100, -5, 120)).toBe(42);
  });

  it("snaps to the target when tau <= 0", () => {
    expect(easeStep(42, 100, 16, 0)).toBe(100);
  });
});

// The spoken-sentence FOLLOW must reach the newly-highlighted sentence PROMPTLY — the
// endpoints were never the problem, the slow easing TAIL was ("the transition lags").
// followSettleMs simulates the per-frame ease so we can lock a responsiveness budget to
// the real constant the hook uses. These fail at the old TAU_MS=200 and pass at 110.
describe("follow responsiveness (FOLLOW_TAU_MS)", () => {
  it("keeps the follow snappy — not the old lazy 200ms tail", () => {
    // A per-sentence follow scroll (~120–400px) must SETTLE well under the old value.
    // At the pre-fix τ=200 these travels needed ~960–1200ms; the budget rejects that.
    for (const travel of [120, 250, 400]) {
      expect(followSettleMs(travel)).toBeLessThan(750);
    }
  });

  it("converges markedly faster than the old τ=200 (kills the crawling tail)", () => {
    // The whole point of the fix: the SAME glide finishes in appreciably less time.
    for (const travel of [120, 250, 400]) {
      expect(followSettleMs(travel, FOLLOW_TAU_MS)).toBeLessThan(followSettleMs(travel, 200) * 0.7);
    }
  });

  it("stays a smooth ease, not a jump (τ comfortably above a single frame)", () => {
    // Snappy but not instantaneous — an ease the eye can follow, near the scrubber-drag
    // feel (SEEK_TAU_MS=100), never a teleport.
    expect(FOLLOW_TAU_MS).toBeGreaterThanOrEqual(80);
    expect(FOLLOW_TAU_MS).toBeLessThanOrEqual(140);
  });

  it("settle time increases monotonically with τ (sanity of the simulator)", () => {
    expect(followSettleMs(250, 80)).toBeLessThan(followSettleMs(250, 160));
  });
});

describe("effectiveDuration", () => {
  it("uses the real duration when finite and positive", () => {
    expect(effectiveDuration(12.5, [10, 20])).toBe(12.5);
  });

  it("estimates from character count when the duration is unknown (streaming)", () => {
    // NaN / 0 / Infinity duration -> fall back to chars / rate.
    expect(effectiveDuration(NaN, [150])).toBeGreaterThan(0);
    expect(effectiveDuration(0, [150])).toBe(effectiveDuration(NaN, [150]));
    expect(effectiveDuration(Infinity, [150])).toBe(effectiveDuration(NaN, [150]));
  });

  it("a longer paragraph estimates a longer duration", () => {
    expect(effectiveDuration(0, [600])).toBeGreaterThan(effectiveDuration(0, [60]));
  });

  it("returns 0 for empty input with no real duration", () => {
    expect(effectiveDuration(NaN, [])).toBe(0);
  });
});
