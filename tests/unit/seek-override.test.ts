import { describe, it, expect } from "vitest";
import { resolveSeekOverride, holdIsCurrent } from "@/lib/seek-override";

describe("resolveSeekOverride", () => {
  it("prefers a pending (deferred) seek over everything", () => {
    expect(
      resolveSeekOverride({
        pendingSeek: { seg: 4, sentence: 2 },
        previewSentence: 7,
        activeSegment: 4,
        hold: { seg: 4, sentence: 1 },
      })
    ).toEqual({ segment: 4, index: 2 });
  });

  it("prefers the active scrubber drag-preview over a passive post-seek hold", () => {
    expect(
      resolveSeekOverride({
        pendingSeek: null,
        previewSentence: 5,
        activeSegment: 2,
        hold: { seg: 2, sentence: 1 },
      })
    ).toEqual({ segment: 2, index: 5 });
  });

  it("falls back to the post-seek hold when there is no pending seek or drag-preview", () => {
    expect(
      resolveSeekOverride({ pendingSeek: null, previewSentence: null, activeSegment: 2, hold: { seg: 2, sentence: 3 } })
    ).toEqual({ segment: 2, index: 3 });
  });

  it("is null (estimate drives the highlight) when nothing overrides", () => {
    expect(
      resolveSeekOverride({ pendingSeek: null, previewSentence: null, activeSegment: 2, hold: null })
    ).toBeNull();
  });

  it("ignores a drag-preview with no active segment", () => {
    expect(
      resolveSeekOverride({ pendingSeek: null, previewSentence: 5, activeSegment: null, hold: null })
    ).toBeNull();
  });
});

describe("holdIsCurrent", () => {
  // The bug this guards: after a new tap, the PREVIOUS tap's postSeekHold lingers
  // in React state for a frame; once the new (backward) seek drops currentTime
  // below that stale target, the stale hold re-activates and flashes the old
  // sentence. The hold must only count when it matches the LATEST requested target.
  it("is true only when the hold matches the latest requested seek target", () => {
    expect(holdIsCurrent({ seg: 2, sentence: 2 }, { seg: 2, sentence: 2 })).toBe(true);
  });

  it("is false for a STALE hold (previous tap's target) vs the latest", () => {
    // tap #3 targeted s2, but postSeekHold still holds tap #2's s6.
    expect(holdIsCurrent({ seg: 2, sentence: 6 }, { seg: 2, sentence: 2 })).toBe(false);
  });

  it("is false across a paragraph mismatch", () => {
    expect(holdIsCurrent({ seg: 1, sentence: 2 }, { seg: 2, sentence: 2 })).toBe(false);
  });

  it("is false when either side is null (no hold / no request yet)", () => {
    expect(holdIsCurrent(null, { seg: 2, sentence: 2 })).toBe(false);
    expect(holdIsCurrent({ seg: 2, sentence: 2 }, null)).toBe(false);
    expect(holdIsCurrent(null, null)).toBe(false);
  });
});
