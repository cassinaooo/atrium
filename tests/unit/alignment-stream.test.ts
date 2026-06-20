import { describe, it, expect } from "vitest";
import { partialAlignment } from "@/hooks/useAlignment";
import { alignedWeights } from "@/lib/alignment-weights";
import { sentenceStartFractions } from "@/lib/sentence-split";

const close = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) <= eps;

// The Phase-2 streaming path: an alignment_ready row carries a CUMULATIVE per-sentence
// timing array (real for finalized, null for pending). partialAlignment turns it into a
// normal Alignment that flows through the EXISTING alignedWeights unchanged.
describe("partialAlignment (streaming row → Alignment)", () => {
  it("returns null for a plain nudge row (no sentences)", () => {
    expect(partialAlignment({ seg: 0, done: true })).toBeNull();
    expect(partialAlignment({ seg: 0, sentences: [] })).toBeNull();
  });

  it("scores only finalized sentences (null start ⇒ null score)", () => {
    const a = partialAlignment({
      sentences: [
        { i: 0, start: 1, end: 2 },
        { i: 1, start: null, end: null },
      ],
    })!;
    expect(a.sentences[0].score).not.toBeNull();
    expect(a.sentences[1].score).toBeNull();
  });

  it("all-finalized row drives real start fractions for every sentence", () => {
    const a = partialAlignment({
      audio_sec: 40,
      sentences: [
        { i: 0, start: 0.3, end: 9 },
        { i: 1, start: 10, end: 24 },
        { i: 2, start: 25, end: 39 },
      ],
    })!;
    const fr = sentenceStartFractions(alignedWeights([100, 100, 100], a)!);
    expect(close(fr[0], 0)).toBe(true);
    expect(close(fr[1], 10 / 40)).toBe(true);
    expect(close(fr[2], 25 / 40)).toBe(true);
  });

  it("partial row anchors the finalized prefix on real times, estimates the pending tail", () => {
    // Sentences 0,1 finalized; 2,3 pending (not yet synthesized). The null-start trust
    // boundary keeps real times for 0,1 and leaves the tail off the real anchors.
    const a = partialAlignment({
      seg: 3,
      done: false,
      audio_sec: 20,
      sentences: [
        { i: 0, start: 0.2, end: 5 },
        { i: 1, start: 6, end: 12 },
        { i: 2, start: null, end: null },
        { i: 3, start: null, end: null },
      ],
    })!;
    expect(a.sentences).toHaveLength(4);
    const fr = sentenceStartFractions(alignedWeights([50, 50, 50, 50], a)!);
    expect(close(fr[0], 0)).toBe(true);
    expect(close(fr[1], 6 / 20)).toBe(true); // anchored on the real finalized start
    expect(fr[2]).toBeGreaterThan(6 / 20); // pending — past the trusted prefix, not a real anchor
  });
});
