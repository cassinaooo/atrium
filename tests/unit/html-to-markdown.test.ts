import { describe, it, expect } from "vitest";
import { htmlToMarkdown } from "@/lib/html-to-markdown";

describe("htmlToMarkdown", () => {
  it("converts bold and italic", () => {
    expect(htmlToMarkdown("<p><strong>bold</strong> and <em>italic</em></p>")).toBe(
      "**bold** and *italic*"
    );
  });

  it("converts links", () => {
    expect(htmlToMarkdown('<p>See <a href="https://x.com">this</a></p>')).toBe(
      "See [this](https://x.com)"
    );
  });

  it("converts headings using atx style", () => {
    expect(htmlToMarkdown("<h2>Title</h2>")).toBe("## Title");
  });

  it("converts unordered lists with dash markers", () => {
    const md = htmlToMarkdown("<ul><li>one</li><li>two</li></ul>");
    // turndown pads list-item content to a 4-char indent.
    expect(md).toBe("-   one\n-   two");
  });

  it("converts blockquotes", () => {
    expect(htmlToMarkdown("<blockquote><p>quoted</p></blockquote>")).toBe("> quoted");
  });

  it("preserves paragraph breaks", () => {
    expect(htmlToMarkdown("<p>first</p><p>second</p>")).toBe("first\n\nsecond");
  });

  it("returns empty string for empty/whitespace html", () => {
    expect(htmlToMarkdown("")).toBe("");
    expect(htmlToMarkdown("   ")).toBe("");
  });
});
