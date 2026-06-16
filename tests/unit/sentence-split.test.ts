import { describe, it, expect } from "vitest";
import {
  sentenceRanges,
  splitSentences,
  sentenceWeights,
  activeSentence,
  sentenceStartFraction,
  sentenceStartFractions,
} from "@/lib/sentence-split";

describe("sentenceRanges", () => {
  it("splits prose into one range per sentence", () => {
    const t = "The cat sat. The dog ran. Birds flew.";
    const r = sentenceRanges(t);
    expect(r).toHaveLength(3);
  });

  it("ranges are contiguous and cover the whole string (no dropped chars)", () => {
    const t = "First one. Second two! Third three?";
    const r = sentenceRanges(t);
    expect(r[0].start).toBe(0);
    expect(r[r.length - 1].end).toBe(t.length);
    for (let i = 1; i < r.length; i++) {
      expect(r[i].start).toBe(r[i - 1].end);
    }
    // Reassembling the slices reproduces the original text exactly.
    expect(r.map((x) => t.slice(x.start, x.end)).join("")).toBe(t);
  });

  it("returns [] for empty / whitespace-only text", () => {
    expect(sentenceRanges("")).toEqual([]);
    expect(sentenceRanges("   \n  ")).toEqual([]);
  });

  it("treats a single sentence (no terminal punctuation) as one range", () => {
    expect(sentenceRanges("just a fragment with no period")).toHaveLength(1);
  });
});

describe("splitSentences", () => {
  it("returns trimmed sentence strings", () => {
    expect(splitSentences("One. Two. Three.")).toEqual([
      "One.",
      "Two.",
      "Three.",
    ]);
  });

  it("drops empty/whitespace", () => {
    expect(splitSentences("   ")).toEqual([]);
  });
});

describe("sentenceWeights", () => {
  it("weights each sentence by its trimmed length (min 1)", () => {
    const w = sentenceWeights("Hi. A much longer sentence here.");
    expect(w).toHaveLength(2);
    expect(w[1]).toBeGreaterThan(w[0]);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(1);
  });
});

describe("activeSentence", () => {
  const even = [1, 1, 1, 1];

  it("progress 0 -> first sentence, fraction 0", () => {
    expect(activeSentence(even, 0)).toEqual({ index: 0, fraction: 0 });
  });

  it("progress at a boundary lands on the next sentence with fraction ~0", () => {
    const a = activeSentence(even, 0.5);
    expect(a.index).toBe(2);
    expect(a.fraction).toBeCloseTo(0, 5);
  });

  it("progress within a sentence reports the intra-sentence fraction", () => {
    const a = activeSentence(even, 0.3);
    expect(a.index).toBe(1);
    expect(a.fraction).toBeCloseTo(0.2, 5);
  });

  it("progress 1 -> last sentence, fraction 1", () => {
    expect(activeSentence(even, 1)).toEqual({ index: 3, fraction: 1 });
  });

  it("clamps out-of-range progress", () => {
    expect(activeSentence(even, -2).index).toBe(0);
    expect(activeSentence(even, 5).index).toBe(3);
  });

  it("honors uneven weights", () => {
    // sentence 0 covers [0,0.75), sentence 1 covers [0.75,1].
    const a = activeSentence([3, 1], 0.8);
    expect(a.index).toBe(1);
    expect(a.fraction).toBeCloseTo(0.2, 5);
  });

  it("empty weights -> safe default", () => {
    expect(activeSentence([], 0.5)).toEqual({ index: 0, fraction: 0 });
  });
});

describe("sentenceStartFractions / sentenceStartFraction", () => {
  it("even weights start at evenly-spaced fractions (0-based, first is 0)", () => {
    expect(sentenceStartFractions([1, 1, 1, 1])).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it("uneven weights start at cumulative-weight fractions", () => {
    // weights 1,3 -> sentence 0 at 0, sentence 1 at 0.25.
    expect(sentenceStartFractions([1, 3])).toEqual([0, 0.25]);
  });

  it("is the inverse of activeSentence (start fraction maps back to the same index)", () => {
    const w = [2, 5, 1, 4];
    const starts = sentenceStartFractions(w);
    starts.forEach((f, i) => {
      // A hair past each start lands squarely inside sentence i.
      expect(activeSentence(w, f + 1e-3).index).toBe(i);
    });
  });

  it("single-index helper clamps the index and handles empty input", () => {
    expect(sentenceStartFraction([1, 3], 1)).toBe(0.25);
    expect(sentenceStartFraction([1, 3], 9)).toBe(0.25); // clamped to last
    expect(sentenceStartFraction([1, 3], -4)).toBe(0); // clamped to first
    expect(sentenceStartFraction([], 0)).toBe(0);
  });
});
