// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { readerPropsFromSnippet, type ReaderSnippet } from "@/lib/reader-props";
import { planReading } from "@/lib/plan-reading";
import { readingMarkdown } from "@/lib/reading-markdown";
import { clipVersion } from "@/lib/clip-version";

// reader-props is the BROWSER replacement for the old server snippet-page computation
// (markdown → safe HTML + per-paragraph segments + audio version), now off the
// navigation critical path. These lock that it produces the shape SnippetView expects,
// derived purely from a snippet the client already holds.
function snip(over: Partial<ReaderSnippet>): ReaderSnippet {
  return {
    speech_text: null,
    refined_markdown: null,
    raw_html: null,
    body_markdown: "First paragraph here.\n\nSecond paragraph, a bit longer than the first one.",
    ...over,
  } as ReaderSnippet;
}

describe("readerPropsFromSnippet", () => {
  it("renders the body markdown to non-empty HTML in the browser", () => {
    const { renderedHtml } = readerPropsFromSnippet(snip({}));
    expect(renderedHtml).toContain("First paragraph");
    expect(renderedHtml).toContain("<p>");
  });

  it("produces one segment per planReading paragraph, each with html + audioVersion + counts", () => {
    const s = snip({});
    const expected = planReading(readingMarkdown(s));
    const { segments } = readerPropsFromSnippet(s);
    expect(segments).toHaveLength(expected.length);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    for (const seg of segments) {
      expect(seg.html).toContain("<p>");
      expect(seg.audioVersion).toMatch(/^[0-9a-z]+$/);
      expect(Array.isArray(seg.wordCounts)).toBe(true);
      expect(Array.isArray(seg.weights)).toBe(true);
    }
  });

  it("per-segment audioVersion is the content hash of that paragraph's spoken text", () => {
    const s = snip({});
    const planned = planReading(readingMarkdown(s));
    const { segments } = readerPropsFromSnippet(s);
    segments.forEach((seg, i) => expect(seg.audioVersion).toBe(clipVersion(planned[i].spoken)));
    // Distinct paragraphs → distinct tokens.
    expect(segments[0].audioVersion).not.toBe(segments[1].audioVersion);
  });

  it("prefers the API-attached whole-snippet audioVersion when present", () => {
    const { audioVersion } = readerPropsFromSnippet(snip({ audioVersion: "server-sha256-token" }));
    expect(audioVersion).toBe("server-sha256-token");
  });

  it("falls back to a content hash for the whole-snippet token when none is attached", () => {
    const { audioVersion } = readerPropsFromSnippet(snip({}));
    expect(audioVersion).toMatch(/^[0-9a-z]+$/);
  });

  it("reads from refined_markdown when present (mirrors readingMarkdown)", () => {
    const { renderedHtml } = readerPropsFromSnippet(
      snip({ refined_markdown: "Refined for the ear.\n\nWith two paragraphs." })
    );
    expect(renderedHtml).toContain("Refined for the ear");
    expect(renderedHtml).not.toContain("First paragraph");
  });

  it("never renders raw_html (only the markdown body)", () => {
    const { renderedHtml, segments } = readerPropsFromSnippet(
      snip({ raw_html: "<script>alert(1)</script><b>injected</b>", body_markdown: "Safe body text." })
    );
    expect(renderedHtml).not.toContain("<script>");
    expect(renderedHtml).not.toContain("injected");
    expect(renderedHtml).toContain("Safe body text");
    expect(segments.join?.("") ?? JSON.stringify(segments)).not.toContain("<script>");
  });
});
