import { describe, it, expect } from "vitest";
import { segmentMarkdown } from "@/lib/markdown-segments";

// A paragraph of ~`sec` estimated spoken seconds (≈ chars/15, no punctuation so the
// estimate is clean). `tag` is a unique leading token so we can tell which paragraph
// ended up where after coalescing.
const para = (tag: string, sec: number) =>
  `${tag} ` + Array(Math.max(1, Math.round((sec * 15) / 6))).fill("alpha").join(" ");

describe("segmentMarkdown", () => {
  it("splits paragraphs into separate segments", () => {
    // Each ≥ the merge floor so they stay distinct (coalescing only folds SHORT ones).
    const segs = segmentMarkdown(`${para("First", 40)}\n\n${para("Second", 40)}\n\n${para("Third", 40)}`);
    expect(segs).toHaveLength(3);
    expect(segs[0].spoken).toContain("First");
    expect(segs[2].spoken).toContain("Third");
  });

  it("keeps a heading and a paragraph as distinct segments, spoken has no markup", () => {
    const segs = segmentMarkdown("# A Title\n\nSome **bold** body.");
    expect(segs).toHaveLength(2); // heading is a non-mergeable anchor
    expect(segs[0].spoken).toBe("A Title");
    expect(segs[1].spoken).toContain("bold");
    expect(segs[1].spoken).not.toContain("*");
  });

  it("keeps a multi-item list as ONE segment (not one per item)", () => {
    const segs = segmentMarkdown("Intro.\n\n- one\n- two\n- three\n\nOutro.");
    expect(segs).toHaveLength(3); // intro, the whole list (anchor), outro
    expect(segs[1].spoken).toContain("one");
    expect(segs[1].spoken).toContain("three");
  });

  it("drops horizontal rules / blank blocks (no spoken text)", () => {
    // Long paras so the dropped-hr neighbours don't then coalesce into each other.
    const segs = segmentMarkdown(`${para("One", 40)}\n\n---\n\n${para("Two", 40)}`);
    expect(segs).toHaveLength(2);
    expect(segs[0].spoken).toContain("One");
    expect(segs[1].spoken).toContain("Two");
  });

  it("strips inline footnote refs from spoken text (never voiced)", () => {
    const segs = segmentMarkdown("Technology is a force.[5] Today we face a new situation.");
    expect(segs).toHaveLength(1);
    expect(segs[0].spoken).not.toContain("[5]");
    expect(segs[0].spoken).toContain("Technology is a force.");
    expect(segs[0].spoken).toContain("Today we face a new situation.");
  });

  it("drops a paragraph that is JUST a footnote marker (empty spoken → no clip)", () => {
    const segs = segmentMarkdown(`${para("One", 40)}\n\n[5]\n\n${para("Two", 40)}`);
    expect(segs).toHaveLength(2); // the "[5]" paragraph is gone
    expect(segs.some((s) => s.spoken.includes("[5]"))).toBe(false);
  });

  it("returns [] for empty/whitespace input", () => {
    expect(segmentMarkdown("")).toEqual([]);
    expect(segmentMarkdown("   \n  ")).toEqual([]);
  });

  it("preserves the source markdown in raw (for rendering)", () => {
    const segs = segmentMarkdown("# Heading\n\nbody");
    expect(segs[0].raw).toContain("# Heading");
  });
});

describe("segmentMarkdown — paragraph coalescing (short → neighbour, ~2min cap, 2 passes)", () => {
  it("merges a short paragraph FORWARD into the following one", () => {
    const segs = segmentMarkdown(`${para("A", 12)}\n\n${para("B", 80)}`);
    expect(segs).toHaveLength(1);
    expect(segs[0].spoken).toContain("A");
    expect(segs[0].spoken).toContain("B");
  });

  it("merges a short TAIL paragraph backward into the previous one", () => {
    const segs = segmentMarkdown(`${para("A", 80)}\n\n${para("B", 12)}`);
    expect(segs).toHaveLength(1);
    expect(segs[0].spoken).toContain("A");
    expect(segs[0].spoken).toContain("B");
  });

  it("does NOT merge two long paragraphs", () => {
    const segs = segmentMarkdown(`${para("A", 80)}\n\n${para("B", 80)}`);
    expect(segs).toHaveLength(2);
  });

  it("respects the ~2min cap (won't merge if the result exceeds it)", () => {
    const segs = segmentMarkdown(`${para("A", 20)}\n\n${para("B", 110)}`); // 130s > 120
    expect(segs).toHaveLength(2);
  });

  it("does not merge paragraphs ACROSS a heading anchor", () => {
    const segs = segmentMarkdown(`${para("A", 12)}\n\n## Section\n\n${para("B", 12)}`);
    expect(segs).toHaveLength(3); // short A, heading, short B — heading keeps them apart
  });
});
