import { describe, it, expect } from "vitest";
import { pollDelayMs, ALIGN_POLL_FLOOR_MS, RETRY_DELAYS_MS } from "@/hooks/useAlignment";

// C (streaming-align-unify): with every alignment request now streaming per-sentence
// rows via the marker stream, the bounded poll ladder is demoted from PRIMARY delivery to a
// safety-net floor. The cadence decision is a pure function of (attempt, streaming):
// the climbing ladder while the stream is silent for a seg, a slow FLOOR once it has
// delivered a partial — which also stops the per-retry /align re-enqueue from stacking
// concurrent aligns while one streams. Either way it stays BOUNDED (never polls forever).
describe("pollDelayMs (poll demotes to a floor once the marker stream delivers)", () => {
  it("climbs the ladder while the stream is silent for the seg", () => {
    expect(pollDelayMs(0, false)).toBe(RETRY_DELAYS_MS[0]);
    expect(pollDelayMs(3, false)).toBe(RETRY_DELAYS_MS[3]);
    // The ladder is the primary-delivery cadence: short early, steady tail.
    expect(pollDelayMs(0, false)).toBeLessThan(pollDelayMs(3, false)!);
  });

  it("drops to the slow floor the moment a partial has arrived for the seg", () => {
    expect(pollDelayMs(0, true)).toBe(ALIGN_POLL_FLOOR_MS);
    expect(pollDelayMs(3, true)).toBe(ALIGN_POLL_FLOOR_MS);
    // The floor is slower than the busiest ladder rung, so a healthy stream isn't
    // shadowed by rapid re-polls (each of which re-fires a Cloud Run /align).
    expect(ALIGN_POLL_FLOOR_MS).toBeGreaterThan(Math.max(...RETRY_DELAYS_MS));
  });

  it("stays bounded either way — the backstop can't poll forever", () => {
    expect(pollDelayMs(RETRY_DELAYS_MS.length, false)).toBeNull();
    expect(pollDelayMs(RETRY_DELAYS_MS.length, true)).toBeNull();
    expect(pollDelayMs(RETRY_DELAYS_MS.length + 5, true)).toBeNull();
  });
});
