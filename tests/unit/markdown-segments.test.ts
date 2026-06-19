import { describe, it, expect } from "vitest";
import { segmentMarkdown } from "@/lib/markdown-segments";

describe("segmentMarkdown", () => {
  it("splits paragraphs into separate segments", () => {
    const segs = segmentMarkdown("First paragraph.\n\nSecond paragraph.\n\nThird.");
    expect(segs).toHaveLength(3);
    expect(segs[0].spoken).toBe("First paragraph.");
    expect(segs[2].spoken).toBe("Third.");
  });

  it("keeps a heading and a paragraph as distinct segments, spoken has no markup", () => {
    const segs = segmentMarkdown("# A Title\n\nSome **bold** body.");
    expect(segs).toHaveLength(2);
    expect(segs[0].spoken).toBe("A Title");
    expect(segs[1].spoken).toContain("bold");
    expect(segs[1].spoken).not.toContain("*");
  });

  it("keeps a multi-item list as ONE segment (not one per item)", () => {
    const segs = segmentMarkdown("Intro.\n\n- one\n- two\n- three\n\nOutro.");
    expect(segs).toHaveLength(3); // intro, the whole list, outro
    expect(segs[1].spoken).toContain("one");
    expect(segs[1].spoken).toContain("three");
  });

  it("drops horizontal rules / blank blocks (no spoken text)", () => {
    const segs = segmentMarkdown("Para one.\n\n---\n\nPara two.");
    expect(segs.map((s) => s.spoken)).toEqual(["Para one.", "Para two."]);
  });

  it("strips inline footnote refs from spoken text (never voiced)", () => {
    const segs = segmentMarkdown("Technology is a force.[5] Today we face a new situation.");
    expect(segs).toHaveLength(1);
    expect(segs[0].spoken).not.toContain("[5]");
    expect(segs[0].spoken).toContain("Technology is a force.");
    expect(segs[0].spoken).toContain("Today we face a new situation.");
  });

  it("drops a paragraph that is JUST a footnote marker (empty spoken → no clip)", () => {
    const segs = segmentMarkdown("Real sentence one here.\n\n[5]\n\nReal sentence two here.");
    expect(segs.map((s) => s.spoken)).toEqual(["Real sentence one here.", "Real sentence two here."]);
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
