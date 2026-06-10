import { describe, it, expect } from "vitest";
import { readingMarkdown } from "@/lib/reading-markdown";

// THE central read-path rule for refinement: everything that displays or
// speaks a snippet derives from readingMarkdown(), so the refined version —
// when present — drives BOTH the rendered blocks and the TTS audio (keeping
// the paragraph highlight aligned with the spoken tracks), and reverting to
// the original is just refined_markdown = null.
describe("readingMarkdown", () => {
  it("returns body_markdown when no refinement exists", () => {
    expect(readingMarkdown({ body_markdown: "# Original", refined_markdown: null })).toBe(
      "# Original"
    );
  });

  it("returns refined_markdown when present", () => {
    expect(
      readingMarkdown({ body_markdown: "# Original", refined_markdown: "Title: Original" })
    ).toBe("Title: Original");
  });

  it("treats a blank refinement as absent", () => {
    expect(readingMarkdown({ body_markdown: "# Original", refined_markdown: "   " })).toBe(
      "# Original"
    );
  });

  it("tolerates the field being undefined (pre-migration rows, share payloads)", () => {
    expect(readingMarkdown({ body_markdown: "# Original" })).toBe("# Original");
  });
});
