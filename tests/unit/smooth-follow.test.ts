import { describe, it, expect } from "vitest";
import { followTarget, easeStep } from "@/lib/smooth-follow";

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
