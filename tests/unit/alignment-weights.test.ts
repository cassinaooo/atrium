import { describe, it, expect } from "vitest";
import { alignedWeights } from "@/lib/alignment-weights";
import { sentenceStartFractions } from "@/lib/sentence-split";
import type { Alignment } from "@/lib/alignment";

function mk(starts: (number | null)[], audioSec: number, quality?: Partial<Alignment["quality"]>): Alignment {
  return {
    aligner_version: 1,
    audio_sec: audioSec,
    sentences: starts.map((start, i) => ({ i, start, end: start, score: start == null ? null : 0.95 })),
    words: [],
    quality: { ok: true, low_conf_from_index: null, mean_score: 0.95, span_coverage: 0.99, ...quality },
  };
}

const close = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) <= eps;

describe("alignedWeights", () => {
  it("produces fractions equal to real start/audio_sec (so consumers use real times)", () => {
    const audio = 40;
    const al = mk([0.3, 10, 25], audio); // 3 sentences
    const w = alignedWeights([100, 100, 100], al)!;
    expect(w).toHaveLength(3);
    const fr = sentenceStartFractions(w);
    // Sentence 0 starts at fraction 0 (leading silence folded into it), 1 at 10/40,
    // 2 at 25/40.
    expect(close(fr[0], 0)).toBe(true);
    expect(close(fr[1], 10 / 40)).toBe(true);
    expect(close(fr[2], 25 / 40)).toBe(true);
  });

  it("returns null on a sentence-count mismatch (defensive guard)", () => {
    const al = mk([0, 10], 30);
    expect(alignedWeights([1, 1, 1], al)).toBeNull();
  });

  it("returns null for a non-positive audio_sec", () => {
    expect(alignedWeights([1, 1], mk([0, 5], 0))).toBeNull();
  });

  it("low-confidence tail: real times before K, estimate distributed after", () => {
    const audio = 40;
    // Sentences 0,1 trustworthy; from index 2 the TTS truncated → estimate the tail.
    const al = mk([0.2, 12, 24, 30], audio, { ok: false, low_conf_from_index: 2 });
    const base = [50, 50, 30, 70]; // char weights for the tail distribution
    const w = alignedWeights(base, al)!;
    const fr = sentenceStartFractions(w);
    // Trusted boundaries are real: sentence 1 at 12/40, sentence 2 (tail start) at 24/40.
    expect(close(fr[1], 12 / 40)).toBe(true);
    expect(close(fr[2], 24 / 40)).toBe(true);
    // The tail (sentences 2,3) splits the remaining 16s by char weight 30:70.
    // Sentence 2's span = fr[3]-fr[2] = 30% of 16; sentence 3's = the rest = 70%.
    expect(close((fr[3] - fr[2]) * audio, (30 / 100) * 16, 0.1)).toBe(true);
    expect(close((1 - fr[3]) * audio, (70 / 100) * 16, 0.1)).toBe(true);
  });

  it("returns null when nothing is trustworthy (low_conf_from_index 0)", () => {
    const al = mk([0.2, 10], 30, { ok: false, low_conf_from_index: 0 });
    expect(alignedWeights([1, 1], al)).toBeNull();
  });

  it("stops trusting at the first null start inside the trusted region", () => {
    const audio = 30;
    // ok=true but sentence 1 has no words (null start) → trust only sentence 0, the
    // rest is distributed by the estimate.
    const al = mk([0.2, null, 18], audio);
    const w = alignedWeights([40, 20, 40], al)!;
    const fr = sentenceStartFractions(w);
    expect(close(fr[0], 0)).toBe(true);
    expect(fr[1]).toBeGreaterThan(0); // estimated, not anchored on the null start
  });
});
