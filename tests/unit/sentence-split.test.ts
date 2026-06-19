import { describe, it, expect } from "vitest";
import {
  sentenceRanges,
  chunkRanges,
  splitSentences,
  sentenceWeights,
  spokenWeight,
  activeSentence,
  sentenceStartFractions,
  sentenceStartFraction,
  stripFootnoteRefs,
  isMarkerOnly,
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

  it("folds a leading section-number label into the first real sentence", () => {
    // "32." is a numbered-paragraph label, not its own sentence — without folding,
    // the first real sentence becomes index 1 at fraction ~0, so tapping the first
    // visible line lands at the very start / the bare number gets highlighted.
    const t = "32. In the year of the council. Then more text here.";
    const r = sentenceRanges(t);
    expect(r).toHaveLength(2);
    expect(r[0].text.trim().startsWith("32. In the year")).toBe(true);
    // Still contiguous + lossless.
    expect(r[0].start).toBe(0);
    expect(r.map((x) => t.slice(x.start, x.end)).join("")).toBe(t);
    // And the first VISIBLE sentence is index 0 (fraction 0), not a phantom index 1.
    expect(sentenceStartFraction(sentenceWeights(t), 0)).toBe(0);
  });

  it("does NOT fold a leading number that is part of a real sentence", () => {
    // "32 cats" is not a label (no terminating period after the number alone).
    const r = sentenceRanges("32 cats ran fast. Then they slept.");
    expect(r).toHaveLength(2);
  });
});

describe("chunkRanges (sub-floor sentence merge)", () => {
  // A sentence comfortably above the ~10s (≈150 weight) floor.
  const long = (label: string) =>
    `${label} ` + "this clause keeps rolling along and on ".repeat(6) + "to the very end.";

  it("merges several SHORT sentences into one chunk (whole paragraph, lossless)", () => {
    const t = "The cat sat. The dog ran. Birds flew.";
    const r = chunkRanges(t);
    expect(r).toHaveLength(1);
    expect(r[0].text).toBe(t);
  });

  it("keeps ABOVE-floor sentences as their own chunks", () => {
    const r = chunkRanges(`${long("A")} ${long("B")}`);
    expect(r).toHaveLength(2);
  });

  it("collapses a short sentence FORWARD into the following one", () => {
    const r = chunkRanges(`Short. ${long("B")} ${long("C")}`);
    expect(r).toHaveLength(2); // [Short.+B][C]
    expect(r[0].text.trim().startsWith("Short.")).toBe(true);
    expect(r[0].text).toContain("B this clause");
  });

  it("merges a trailing short remainder BACKWARD into the previous chunk", () => {
    const r = chunkRanges(`${long("A")} ${long("B")} Tiny tail.`);
    expect(r).toHaveLength(2); // [A][B+Tiny tail.]
    expect(r[r.length - 1].text.trim().endsWith("Tiny tail.")).toBe(true);
  });

  it("stays contiguous + lossless after merging", () => {
    const t = `Short one. ${long("B")} mid bit. ${long("C")} tail.`;
    const r = chunkRanges(t);
    expect(r[0].start).toBe(0);
    expect(r[r.length - 1].end).toBe(t.length);
    for (let i = 1; i < r.length; i++) expect(r[i].start).toBe(r[i - 1].end);
    expect(r.map((x) => t.slice(x.start, x.end)).join("")).toBe(t);
  });

  it("leaves a single sentence alone (nothing to merge)", () => {
    expect(chunkRanges("Just this one short line.")).toHaveLength(1);
    expect(chunkRanges(long("A"))).toHaveLength(1);
  });
});

describe("footnote handling (stripFootnoteRefs / isMarkerOnly)", () => {
  it("strips inline bracketed footnote refs (spoken text)", () => {
    expect(stripFootnoteRefs("...energy on this.[5] Today, however")).toBe(
      "...energy on this. Today, however"
    );
    expect(stripFootnoteRefs("a[1] b[22] c[333]")).toBe("a b c");
  });

  it("does NOT strip legitimate parentheticals / years / lettered refs", () => {
    expect(stripFootnoteRefs("founded in (2024) and noted [sic] here")).toBe(
      "founded in (2024) and noted [sic] here"
    );
    expect(stripFootnoteRefs("see [1:5] of the text")).toBe("see [1:5] of the text");
  });

  it("isMarkerOnly: true for a whole-string marker, false for real content", () => {
    for (const m of ["[4]", "(4)", "5.", "7)", "  [12] "]) expect(isMarkerOnly(m)).toBe(true);
    for (const t of ["[4] Today", "Today.", "(2024)", "[sic]"]) expect(isMarkerOnly(t)).toBe(false);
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

describe("spokenWeight", () => {
  it("counts a number as its SPOKEN length, not its digit count", () => {
    // "1962" speaks as ~"nineteen sixty-two": a digit-heavy fragment must weigh far
    // more than its 4 chars, or the duration estimate reads ~half the truth and a
    // late-sentence seek lands mid-clip.
    const plain = spokenWeight("In the year");
    const dated = spokenWeight("In the year 1962");
    expect(dated - plain).toBeGreaterThanOrEqual(16); // +4 chars + 4×4 for the digits
  });

  it("adds a pause budget for punctuation (silence isn't in the character stream)", () => {
    expect(spokenWeight("Yes, indeed.")).toBeGreaterThan("Yes indeed".length);
    // an end mark (~0.6s) weighs more than a comma (~0.27s)
    expect(spokenWeight("Done.") - spokenWeight("Done")).toBeGreaterThan(
      spokenWeight("a, b") - spokenWeight("a b")
    );
  });

  it("never returns less than 1", () => {
    expect(spokenWeight("")).toBe(1);
    expect(spokenWeight("   ")).toBe(1);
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

describe("sentenceStartFractions", () => {
  it("even weights -> evenly spaced starts beginning at 0", () => {
    expect(sentenceStartFractions([1, 1, 1, 1])).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it("honors uneven weights (start = cumulative left edge)", () => {
    // sentence 0 covers [0,0.75); sentence 1 starts at 0.75.
    expect(sentenceStartFractions([3, 1])).toEqual([0, 0.75]);
  });

  it("first sentence always starts at 0", () => {
    expect(sentenceStartFractions([5, 2, 9])[0]).toBe(0);
  });

  it("empty -> []", () => {
    expect(sentenceStartFractions([])).toEqual([]);
  });

  // The headline invariant for sentence-seek: seeking to a sentence's start
  // fraction must put activeSentence right at the START of that same sentence
  // (index k, fraction ~0) — otherwise a tap lands in the wrong sentence.
  it("is the inverse of activeSentence: start fraction k -> sentence k, fraction ~0", () => {
    const weights = [3, 1, 5, 2];
    const starts = sentenceStartFractions(weights);
    starts.forEach((frac, k) => {
      const a = activeSentence(weights, frac);
      expect(a.index).toBe(k);
      expect(a.fraction).toBeCloseTo(0, 5);
    });
  });
});

describe("sentenceStartFraction", () => {
  it("returns the start of the given sentence", () => {
    expect(sentenceStartFraction([3, 1], 1)).toBeCloseTo(0.75, 5);
  });

  it("clamps the index into range", () => {
    expect(sentenceStartFraction([3, 1], -5)).toBe(0);
    expect(sentenceStartFraction([3, 1], 99)).toBeCloseTo(0.75, 5);
  });

  it("empty -> 0", () => {
    expect(sentenceStartFraction([], 0)).toBe(0);
  });
});
