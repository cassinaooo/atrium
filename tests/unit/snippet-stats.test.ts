import { describe, it, expect } from "vitest";
import {
  suggestTitleFromBody,
  countWords,
  listenMinutes,
  bodyPreview,
} from "@/lib/snippet-stats";

describe("suggestTitleFromBody", () => {
  it("uses the first non-empty line", () => {
    expect(suggestTitleFromBody("\n\nHello world\nsecond line")).toBe("Hello world");
  });

  it("strips a leading markdown heading marker", () => {
    expect(suggestTitleFromBody("# My Heading\nbody")).toBe("My Heading");
  });

  it("strips surrounding bold/italic emphasis", () => {
    expect(suggestTitleFromBody("**Bold title**")).toBe("Bold title");
  });

  it("returns empty string for empty body", () => {
    expect(suggestTitleFromBody("   \n  ")).toBe("");
  });

  it("caps very long first lines", () => {
    const long = "x".repeat(300);
    expect(suggestTitleFromBody(long).length).toBeLessThanOrEqual(120);
  });
});

describe("countWords", () => {
  it("counts whitespace-separated words", () => {
    expect(countWords("one two three")).toBe(3);
  });

  it("ignores markdown emphasis markers around words", () => {
    expect(countWords("**bold** and _italic_ text")).toBe(4);
  });

  it("returns 0 for empty input", () => {
    expect(countWords("   \n")).toBe(0);
  });
});

describe("listenMinutes", () => {
  it("estimates at 200 wpm, rounding", () => {
    expect(listenMinutes(400)).toBe(2);
    expect(listenMinutes(300)).toBe(2); // 1.5 -> 2
  });

  it("is at least 1 minute for any non-empty content", () => {
    expect(listenMinutes(10)).toBe(1);
  });

  it("is 0 for empty content", () => {
    expect(listenMinutes(0)).toBe(0);
  });
});

describe("bodyPreview", () => {
  it("collapses whitespace and newlines", () => {
    expect(bodyPreview("line one\n\nline   two")).toBe("line one line two");
  });

  it("strips markdown emphasis for a clean preview", () => {
    expect(bodyPreview("**bold** text")).toBe("bold text");
  });

  it("truncates to the max length with an ellipsis", () => {
    const out = bodyPreview("a ".repeat(200), 140);
    expect(out.length).toBeLessThanOrEqual(141); // 140 + ellipsis char
    expect(out.endsWith("…")).toBe(true);
  });

  it("does not add an ellipsis when under the limit", () => {
    expect(bodyPreview("short", 140)).toBe("short");
  });
});
