import { describe, it, expect } from "vitest";
import { partialAlignment } from "@/hooks/useAlignment";
import { alignedWeights } from "@/lib/alignment-weights";
import { sentenceStartFractions, activeSentence } from "@/lib/sentence-split";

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

  it("partial: prefix on real times, tail keeps the FULL estimate (no collapse → no last-sentence flash)", () => {
    // The seg-82 regression. A long paragraph (~140s by char estimate): 14 sentences,
    // ~10s each. A streaming partial has finalized only the first 2 sentences, and its
    // audio_sec is the SYNTHESIZED-SO-FAR length (~14s), NOT the clip total.
    const base = Array.from({ length: 14 }, () => 150); // 150 / CHARS_PER_SEC(15) = 10s each
    const a = partialAlignment({
      seg: 82,
      done: false,
      audio_sec: 14,
      sentences: [
        { i: 0, start: 0.5, end: 7 },
        { i: 1, start: 7, end: 14 },
        ...Array.from({ length: 12 }, (_, j) => ({ i: j + 2, start: null, end: null })),
      ],
    })!;
    const w = alignedWeights(base, a)!;

    // The tail must NOT collapse: the paragraph still spans ~its full length, so the
    // highlight's duration denominator stays ~140s (not the 14s synth-so-far). Otherwise
    // a playhead PAST 14s makes progress clamp to 1 → the LAST sentence flashes (seg-82).
    const durSec = w.reduce((s, x) => s + x, 0) / 15;
    expect(durSec).toBeGreaterThan(100); // ~134, NOT ~14

    // Prefix anchored on the real finalized start, relative to the FULL clip.
    const fr = sentenceStartFractions(w);
    expect(close(fr[0], 0)).toBe(true);
    expect(fr[1]).toBeLessThan(0.2); // ~7/134, NOT the old 7/14 = 0.5
    expect(fr[1]).toBeGreaterThan(0); // still anchored, not zero

    // The regression itself: a mid-clip progress lands on a MIDDLE sentence, never the last.
    expect(activeSentence(w, 0.3).index).toBeGreaterThan(0);
    expect(activeSentence(w, 0.3).index).toBeLessThan(13);
  });
});
