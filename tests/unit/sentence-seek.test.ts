import { describe, it, expect } from "vitest";
import { seekTargetSeconds } from "@/lib/sentence-seek";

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
