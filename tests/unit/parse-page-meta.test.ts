import { describe, it, expect } from "vitest";
import { parsePageMeta } from "@/lib/fetch-meta";

const BASE = "https://example.com/article";

function html(head: string) {
  return `<!DOCTYPE html><html><head>${head}</head><body></body></html>`;
}

describe("parsePageMeta", () => {
  it("prefers og:title over <title>", () => {
    const result = parsePageMeta(
      html(`<title>Page Title</title>
            <meta property="og:title" content="OG Title" />`),
      BASE
    );
    expect(result.title).toBe("OG Title");
  });

  it("falls back to <title> when og:title is absent", () => {
    const result = parsePageMeta(html(`<title>Page Title</title>`), BASE);
    expect(result.title).toBe("Page Title");
  });

  it("falls back to hostname when both og:title and <title> are absent", () => {
    const result = parsePageMeta(html(""), BASE);
    expect(result.title).toBe("example.com");
  });

  it("trims and truncates title to 500 chars", () => {
    const long = "A".repeat(600);
    const result = parsePageMeta(html(`<meta property="og:title" content="  ${long}  " />`), BASE);
    expect(result.title).toHaveLength(500);
    expect(result.title.startsWith("A")).toBe(true);
  });

  it("extracts og:description as excerpt", () => {
    const result = parsePageMeta(
      html(`<meta property="og:description" content="A great article about things." />`),
      BASE
    );
    expect(result.excerpt).toBe("A great article about things.");
  });

  it("truncates excerpt to 200 chars", () => {
    const long = "B".repeat(250);
    const result = parsePageMeta(
      html(`<meta property="og:description" content="${long}" />`),
      BASE
    );
    expect(result.excerpt).toHaveLength(200);
  });

  it("returns empty excerpt when og:description is absent", () => {
    const result = parsePageMeta(html("<title>No desc</title>"), BASE);
    expect(result.excerpt).toBe("");
  });

  it("extracts a valid HTTPS og:image as cover_url", () => {
    const result = parsePageMeta(
      html(`<meta property="og:image" content="https://cdn.example.com/img.jpg" />`),
      BASE
    );
    expect(result.cover_url).toBe("https://cdn.example.com/img.jpg");
  });

  it("resolves a root-relative og:image against the base URL", () => {
    const result = parsePageMeta(
      html(`<meta property="og:image" content="/static/og.png" />`),
      BASE
    );
    expect(result.cover_url).toBe("https://example.com/static/og.png");
  });

  it("rejects HTTP og:image (non-HTTPS)", () => {
    const result = parsePageMeta(
      html(`<meta property="og:image" content="http://cdn.example.com/img.jpg" />`),
      BASE
    );
    expect(result.cover_url).toBeNull();
  });

  it("rejects private-IP og:image (SSRF guard)", () => {
    const result = parsePageMeta(
      html(`<meta property="og:image" content="https://192.168.1.1/img.jpg" />`),
      BASE
    );
    expect(result.cover_url).toBeNull();
  });

  it("returns null cover_url when og:image is absent", () => {
    const result = parsePageMeta(html("<title>No image</title>"), BASE);
    expect(result.cover_url).toBeNull();
  });

  it("handles all three og tags together", () => {
    const result = parsePageMeta(
      html(`
        <meta property="og:title" content="My Article" />
        <meta property="og:description" content="Short summary." />
        <meta property="og:image" content="https://cdn.example.com/cover.png" />
      `),
      BASE
    );
    expect(result.title).toBe("My Article");
    expect(result.excerpt).toBe("Short summary.");
    expect(result.cover_url).toBe("https://cdn.example.com/cover.png");
  });

  it("handles malformed og:image URL gracefully", () => {
    const result = parsePageMeta(
      html(`<meta property="og:image" content="not a url at all" />`),
      BASE
    );
    expect(result.cover_url).toBeNull();
  });

  describe("favicon_url (card thumbnail / site logo)", () => {
    it("resolves a declared rel=icon href against the base URL", () => {
      const result = parsePageMeta(
        html(`<link rel="icon" href="/assets/favicon.png" />`),
        BASE
      );
      expect(result.favicon_url).toBe("https://example.com/assets/favicon.png");
    });

    it("matches href-before-rel attribute ordering", () => {
      const result = parsePageMeta(
        html(`<link href="https://cdn.example.com/icon.svg" rel="shortcut icon" />`),
        BASE
      );
      expect(result.favicon_url).toBe("https://cdn.example.com/icon.svg");
    });

    it("accepts apple-touch-icon (any rel token containing 'icon')", () => {
      const result = parsePageMeta(
        html(`<link rel="apple-touch-icon" href="/touch.png" />`),
        BASE
      );
      expect(result.favicon_url).toBe("https://example.com/touch.png");
    });

    it("falls back to /favicon.ico at the origin when none is declared", () => {
      const result = parsePageMeta(html(`<title>No icon link</title>`), BASE);
      expect(result.favicon_url).toBe("https://example.com/favicon.ico");
    });

    it("falls back to /favicon.ico when the declared icon is not https", () => {
      const result = parsePageMeta(
        html(`<link rel="icon" href="http://example.com/insecure.ico" />`),
        BASE
      );
      expect(result.favicon_url).toBe("https://example.com/favicon.ico");
    });
  });
});
