import { describe, it, expect } from "vitest";
import { classifyShare } from "@/lib/classify-share";

describe("classifyShare — URL-vs-text dispatch", () => {
  it("treats a bare URL in the `url` param as a reading-list link", () => {
    const r = classifyShare({ url: "https://example.com/article" });
    expect(r.kind).toBe("url");
    expect(r.url).toBe("https://example.com/article");
  });

  it("treats a bare URL in the `text` param as a reading-list link", () => {
    // Chrome often puts the shared URL into `text` when sharing a tab.
    const r = classifyShare({ text: "https://example.com/article" });
    expect(r.kind).toBe("url");
    expect(r.url).toBe("https://example.com/article");
  });

  it("ignores surrounding whitespace when detecting a bare URL", () => {
    const r = classifyShare({ text: "  https://example.com/article \n" });
    expect(r.kind).toBe("url");
    expect(r.url).toBe("https://example.com/article");
  });

  it("treats free text as a snippet", () => {
    const r = classifyShare({ text: "A profound thought worth keeping." });
    expect(r.kind).toBe("snippet");
    expect(r.snippet?.text).toBe("A profound thought worth keeping.");
    expect(r.snippet?.sourceUrl).toBeNull();
  });

  it("treats text + a URL mixed in as a snippet (not a bare URL)", () => {
    const r = classifyShare({ text: "Great read: https://example.com/article" });
    expect(r.kind).toBe("snippet");
    expect(r.snippet?.text).toBe("Great read: https://example.com/article");
  });

  it("treats a selection (text) + separate page url as a snippet, capturing source", () => {
    const r = classifyShare({
      text: "Highlighted passage from the page.",
      url: "https://example.com/article",
    });
    expect(r.kind).toBe("snippet");
    expect(r.snippet?.text).toBe("Highlighted passage from the page.");
    expect(r.snippet?.sourceUrl).toBe("https://example.com/article");
  });

  it("prefers the bare-URL classification when text equals the url param", () => {
    const r = classifyShare({
      text: "https://example.com/article",
      url: "https://example.com/article",
    });
    expect(r.kind).toBe("url");
    expect(r.url).toBe("https://example.com/article");
  });

  it("falls back to the url param when text is empty/whitespace", () => {
    const r = classifyShare({ text: "   ", url: "https://example.com/x" });
    expect(r.kind).toBe("url");
    expect(r.url).toBe("https://example.com/x");
  });

  it("treats a non-http(s) scheme as text, not a link", () => {
    const r = classifyShare({ text: "mailto:someone@example.com" });
    expect(r.kind).toBe("snippet");
  });

  it("returns empty when nothing is shared", () => {
    const r = classifyShare({});
    expect(r.kind).toBe("empty");
  });
});
