import { describe, it, expect, vi, beforeEach } from "vitest";
import { savePassage, saveLink, SaveContentError } from "@/lib/save-content";
import { createSnippet } from "@/lib/snippets-db";
import { createItem, getTopPosition } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { validatePublicUrl } from "@/lib/validate-url";

// The save helpers are the single path both the MCP tools and the HTTP routes
// build on, so the tests assert what the helper BUILDS (the args handed to the
// db layer), not a mock echo.
vi.mock("@/lib/snippets-db", () => ({ createSnippet: vi.fn() }));
vi.mock("@/lib/db", () => ({ createItem: vi.fn(), getTopPosition: vi.fn() }));
vi.mock("@/lib/fetch-meta", () => ({ fetchPageMeta: vi.fn() }));
vi.mock("@/lib/validate-url", () => ({ validatePublicUrl: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSnippet).mockResolvedValue({ id: "s1" } as never);
  vi.mocked(createItem).mockResolvedValue({ id: "i1" } as never);
  vi.mocked(getTopPosition).mockResolvedValue(-5);
});

describe("savePassage", () => {
  it("saves markdown as a snippet under the given user, deriving a title", async () => {
    await savePassage("google-123", { text: "# Hello world\n\nSome body text." });
    expect(createSnippet).toHaveBeenCalledTimes(1);
    const [googleId, snippet] = vi.mocked(createSnippet).mock.calls[0];
    expect(googleId).toBe("google-123");
    expect(snippet.body_markdown).toBe("# Hello world\n\nSome body text.");
    expect(snippet.title.length).toBeGreaterThan(0); // derived, non-empty
    expect(snippet.source_url).toBeNull();
  });

  it("prefers an explicit title and source_url, trimmed and capped", async () => {
    await savePassage("g", {
      text: "body",
      title: "  My Title  ",
      sourceUrl: "  https://example.com/x  ",
    });
    const snippet = vi.mocked(createSnippet).mock.calls[0][1];
    expect(snippet.title).toBe("My Title");
    expect(snippet.source_url).toBe("https://example.com/x");
  });

  it("rejects empty text without touching the db", async () => {
    await expect(savePassage("g", { text: "   " })).rejects.toBeInstanceOf(
      SaveContentError
    );
    expect(createSnippet).not.toHaveBeenCalled();
  });

  it("threads a caller-supplied origin into the snippet, defaulting to none (→ db 'user')", async () => {
    await savePassage("g", { text: "body" }, "agent");
    expect(vi.mocked(createSnippet).mock.calls[0][1].origin).toBe("agent");

    await savePassage("g", { text: "body" });
    expect(vi.mocked(createSnippet).mock.calls[1][1].origin).toBeUndefined();
  });
});

describe("saveLink", () => {
  it("SSRF-validates, fetches metadata, and creates a link item", async () => {
    vi.mocked(fetchPageMeta).mockResolvedValue({
      title: "Real Title",
      cover_url: "https://ex.com/og.png",
      favicon_url: "https://ex.com/fav.ico",
      excerpt: "blurb",
    } as never);

    await saveLink("google-9", { url: "https://ex.com/post" });

    expect(validatePublicUrl).toHaveBeenCalledWith("https://ex.com/post");
    const [googleId, item] = vi.mocked(createItem).mock.calls[0];
    expect(googleId).toBe("google-9");
    expect(item.type).toBe("link");
    expect(item.url).toBe("https://ex.com/post");
    expect(item.title).toBe("Real Title");
    expect(item.favicon_url).toBe("https://ex.com/fav.ico");
    expect(item.position).toBe(-5);
    expect(item.archival_status).toBe("active");
  });

  it("falls back to hostname title and default favicon when metadata fails", async () => {
    vi.mocked(fetchPageMeta).mockResolvedValue(null as never);
    await saveLink("g", { url: "https://news.example.org/a" });
    const item = vi.mocked(createItem).mock.calls[0][1];
    expect(item.title).toBe("news.example.org");
    expect(item.favicon_url).toBe("https://news.example.org/favicon.ico");
    expect(item.excerpt).toBe("");
  });

  it("threads a caller-supplied origin into the item, defaulting to none (→ db 'user')", async () => {
    vi.mocked(fetchPageMeta).mockResolvedValue(null as never);
    await saveLink("g", { url: "https://ex.com/a" }, "agent");
    expect(vi.mocked(createItem).mock.calls[0][1].origin).toBe("agent");

    await saveLink("g", { url: "https://ex.com/b" });
    expect(vi.mocked(createItem).mock.calls[1][1].origin).toBeUndefined();
  });

  it("propagates the SSRF guard rejection and never writes", async () => {
    vi.mocked(validatePublicUrl).mockImplementation(() => {
      throw new Error("Blocked private address");
    });
    await expect(saveLink("g", { url: "http://169.254.169.254/" })).rejects.toThrow(
      /Blocked private address/
    );
    expect(createItem).not.toHaveBeenCalled();
  });
});
