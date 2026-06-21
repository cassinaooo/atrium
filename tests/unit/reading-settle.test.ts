import { describe, it, expect } from "vitest";
import { paragraphSettled } from "@/lib/reading-settle";

const NONE: ReadonlySet<number> = new Set();

describe("paragraphSettled (#128 — withhold estimated markers/time until settled)", () => {
  it("is settled when no paragraph is active (nothing to withhold)", () => {
    expect(paragraphSettled(null, { enabled: true, ready: NONE, exhausted: NONE })).toBe(true);
  });

  it("is settled in estimate-only mode (alignment disabled) — paint exactly as before", () => {
    // Even with no canonical alignment, estimate mode never withholds: the estimate is
    // the only data and won't shift. This keeps CI's estimate-mode specs untouched.
    expect(paragraphSettled(3, { enabled: false, ready: NONE, exhausted: NONE })).toBe(true);
  });

  it("is NOT settled while alignment is pending (cold paragraph, only partials so far)", () => {
    // ready = canonical-landed; exhausted = gave up. Neither → withhold (markers hidden,
    // time "--:--") so the estimate is never painted then shifted.
    expect(paragraphSettled(3, { enabled: true, ready: NONE, exhausted: NONE })).toBe(false);
  });

  it("settles once the canonical alignment lands for the active segment (all-at-once)", () => {
    expect(paragraphSettled(3, { enabled: true, ready: new Set([3]), exhausted: NONE })).toBe(true);
  });

  it("does NOT settle off another segment's canonical alignment", () => {
    expect(paragraphSettled(3, { enabled: true, ready: new Set([1, 2]), exhausted: NONE })).toBe(false);
  });

  it("settles via the exhaustion fallback (poll gave up → reveal the estimate, never hang)", () => {
    expect(paragraphSettled(3, { enabled: true, ready: NONE, exhausted: new Set([3]) })).toBe(true);
  });
});
