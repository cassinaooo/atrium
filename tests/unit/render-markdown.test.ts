import { describe, it, expect } from "vitest";
import { renderMarkdownToSafeHtml } from "@/lib/render-markdown";

describe("renderMarkdownToSafeHtml", () => {
  it("renders basic markdown formatting", () => {
    const html = renderMarkdownToSafeHtml("# Title\n\n**bold** and *italic*");
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
  });

  it("renders links and lists", () => {
    const html = renderMarkdownToSafeHtml("- one\n- two\n\n[x](https://e.com)");
    expect(html).toContain("<ul>");
    expect(html).toContain('href="https://e.com"');
  });

  it("strips embedded script tags (XSS guard)", () => {
    const html = renderMarkdownToSafeHtml("hi <script>alert(1)</script> there");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("alert(1)");
  });

  it("strips event-handler attributes (XSS guard)", () => {
    const html = renderMarkdownToSafeHtml('<img src=x onerror="alert(1)">');
    expect(html).not.toContain("onerror");
  });

  it("strips javascript: link schemes (XSS guard)", () => {
    const html = renderMarkdownToSafeHtml("[click](javascript:alert(1))");
    expect(html).not.toContain("javascript:");
  });

  it("returns empty string for empty input", () => {
    expect(renderMarkdownToSafeHtml("")).toBe("");
  });
});
