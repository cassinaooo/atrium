import { describe, it, expect } from "vitest";
import { sentenceStartCertain } from "@/lib/alignment-weights";
import type { Alignment } from "@/lib/alignment";

function mk(starts: (number | null)[], quality?: Partial<Alignment["quality"]>): Alignment {
  return {
    aligner_version: 1,
    audio_sec: 100,
    sentences: starts.map((start, i) => ({ i, start, end: start, score: start == null ? null : 0.95 })),
    words: [],
    quality: { ok: true, low_conf_from_index: null, mean_score: 0.95, span_coverage: 0.99, ...quality },
  };
}

// "Certain" = the alignment is present AND this sentence has a real, trusted start
// timestamp — i.e. we know with certainty where its audio begins. Mirrors the K /
// low_conf trust boundary used by alignedWeights so the gate and the weights agree.
describe("sentenceStartCertain", () => {
  it("is false when there is no alignment yet (still fetching)", () => {
    expect(sentenceStartCertain(undefined, 0)).toBe(false);
    expect(sentenceStartCertain(null, 1)).toBe(false);
  });

  it("is true for every sentence of a fully-aligned (quality.ok) paragraph", () => {
    const a = mk([0.3, 10, 25]);
    expect(sentenceStartCertain(a, 0)).toBe(true);
    expect(sentenceStartCertain(a, 1)).toBe(true);
    expect(sentenceStartCertain(a, 2)).toBe(true);
  });

  it("is false past the low-confidence trust boundary (partial alignment)", () => {
    // Trusted for sentences < 2, estimate beyond.
    const a = mk([0.3, 10, 25, 40], { ok: false, low_conf_from_index: 2 });
    expect(sentenceStartCertain(a, 0)).toBe(true);
    expect(sentenceStartCertain(a, 1)).toBe(true);
    expect(sentenceStartCertain(a, 2)).toBe(false);
    expect(sentenceStartCertain(a, 3)).toBe(false);
  });

  it("is false for a null (no-word) start inside the trusted region", () => {
    const a = mk([0.3, null, 25]);
    expect(sentenceStartCertain(a, 0)).toBe(true);
    expect(sentenceStartCertain(a, 1)).toBe(false);
  });

  it("is false out of range", () => {
    const a = mk([0.3, 10]);
    expect(sentenceStartCertain(a, -1)).toBe(false);
    expect(sentenceStartCertain(a, 2)).toBe(false);
  });

  it("low_conf_from_index = 0 (nothing trustworthy) ⇒ no sentence is certain", () => {
    const a = mk([0.3, 10, 25], { ok: false, low_conf_from_index: 0 });
    expect(sentenceStartCertain(a, 0)).toBe(false);
  });
});
