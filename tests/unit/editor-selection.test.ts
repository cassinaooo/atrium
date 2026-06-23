import { describe, it, expect } from "vitest";
import {
  sentenceBoundaries,
  paragraphBoundaries,
  extendToBoundary,
  extendToDocEdge,
  currentSentence,
} from "@/lib/editor-selection";

// Three sentences in one paragraph; offsets are stable to count by hand:
// "One. Two. Three."
//  0123456789...
const S = "One. Two. Three.";
// starts: "One." @0, "Two." @5, "Three." @10  → boundaries [0,5,10,16]

describe("sentenceBoundaries", () => {
  it("brackets sentence starts with 0 and the text length", () => {
    expect(sentenceBoundaries(S)).toEqual([0, 5, 10, S.length]);
  });
  it("returns [0] for empty and [0,len] for whitespace-only", () => {
    expect(sentenceBoundaries("")).toEqual([0]);
    expect(sentenceBoundaries("   ")).toEqual([0, 3]);
  });
});

describe("paragraphBoundaries", () => {
  it("splits on blank lines and brackets with 0 and length", () => {
    const t = "Para one.\n\nPara two.\n\nPara three.";
    const b = paragraphBoundaries(t);
    expect(b[0]).toBe(0);
    expect(b[b.length - 1]).toBe(t.length);
    // boundary at the start of "Para two." and "Para three."
    expect(b).toContain(t.indexOf("Para two."));
    expect(b).toContain(t.indexOf("Para three."));
  });
  it("collapses runs of blank lines into one boundary at the next paragraph", () => {
    const t = "A\n\n\n\nB";
    expect(paragraphBoundaries(t)).toEqual([0, t.indexOf("B"), t.length]);
  });
});

describe("extendToBoundary — collapsed caret moves", () => {
  const b = sentenceBoundaries(S); // [0,5,10,16]
  it("next moves the caret to the following boundary", () => {
    expect(extendToBoundary(b, { start: 0, end: 0 }, "next")).toEqual({ start: 5, end: 5 });
    expect(extendToBoundary(b, { start: 6, end: 6 }, "next")).toEqual({ start: 10, end: 10 });
  });
  it("next from the last sentence parks at end-of-text and doesn't overshoot", () => {
    expect(extendToBoundary(b, { start: 12, end: 12 }, "next")).toEqual({ start: 16, end: 16 });
    expect(extendToBoundary(b, { start: 16, end: 16 }, "next")).toEqual({ start: 16, end: 16 });
  });
  it("prev moves the caret to the preceding boundary", () => {
    expect(extendToBoundary(b, { start: 12, end: 12 }, "prev")).toEqual({ start: 10, end: 10 });
    expect(extendToBoundary(b, { start: 5, end: 5 }, "prev")).toEqual({ start: 0, end: 0 });
    expect(extendToBoundary(b, { start: 0, end: 0 }, "prev")).toEqual({ start: 0, end: 0 });
  });
});

describe("extendToBoundary — extends an existing selection, anchoring the far edge", () => {
  const b = sentenceBoundaries(S); // [0,5,10,16]
  it("next grows the trailing edge, keeping start", () => {
    expect(extendToBoundary(b, { start: 0, end: 5 }, "next")).toEqual({ start: 0, end: 10 });
  });
  it("prev grows the leading edge, keeping end", () => {
    expect(extendToBoundary(b, { start: 10, end: 16 }, "prev")).toEqual({ start: 5, end: 16 });
  });
});

describe("extendToDocEdge", () => {
  it("first/last move a collapsed caret to the document edges", () => {
    expect(extendToDocEdge(16, { start: 8, end: 8 }, "first")).toEqual({ start: 0, end: 0 });
    expect(extendToDocEdge(16, { start: 8, end: 8 }, "last")).toEqual({ start: 16, end: 16 });
  });
  it("first/last extend a selection to the document edges", () => {
    expect(extendToDocEdge(16, { start: 5, end: 10 }, "first")).toEqual({ start: 0, end: 10 });
    expect(extendToDocEdge(16, { start: 5, end: 10 }, "last")).toEqual({ start: 5, end: 16 });
  });
});

describe("currentSentence", () => {
  it("returns the sentence range containing the caret", () => {
    // caret inside "Two." (offsets 5..9)
    expect(currentSentence(S, 6)).toEqual({ start: 5, end: 10 });
  });
  it("snaps a caret at end-of-text to the last sentence", () => {
    expect(currentSentence(S, S.length)).toEqual({ start: 10, end: 16 });
  });
  it("returns the whole document for empty/whitespace input", () => {
    expect(currentSentence("", 0)).toEqual({ start: 0, end: 0 });
    expect(currentSentence("   ", 1)).toEqual({ start: 0, end: 3 });
  });
});
