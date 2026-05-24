import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/ssrf-fetch", () => ({
  ssrfSafeFetch: vi.fn(),
  FETCH_TIMEOUT_MS: 15000,
}));
vi.mock("@/lib/validate-url", () => ({ validatePublicUrl: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("pdf-lib", () => ({
  PDFDocument: { load: vi.fn() },
}));

import { ssrfSafeFetch } from "@/lib/ssrf-fetch";
import { PDFDocument } from "pdf-lib";
import { fetchPageMeta } from "@/lib/fetch-meta";

function mockHtmlResponse(html: string) {
  return {
    ok: true,
    text: async () => html,
    headers: { get: () => null },
    body: null,
  } as unknown as Response;
}

function mockPdfResponse(bytes: Uint8Array, contentLength?: number) {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
  return {
    ok: true,
    headers: {
      get: (h: string) =>
        h === "content-length" ? String(contentLength ?? bytes.length) : null,
    },
    body: stream,
  } as unknown as Response;
}

// ── arxiv rewrite ────────────────────────────────────────────────────────────

describe("fetchPageMeta — arxiv PDF URL rewrite", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rewrites arxiv.org/pdf/{id} to arxiv.org/abs/{id} and extracts OG tags", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockHtmlResponse(`<html><head>
        <meta property="og:title" content="Attention Is All You Need" />
        <meta property="og:description" content="We propose the Transformer." />
      </head></html>`)
    );

    const result = await fetchPageMeta("https://arxiv.org/pdf/1706.03762");

    expect(result.title).toBe("Attention Is All You Need");
    expect(result.excerpt).toBe("We propose the Transformer.");
    expect(vi.mocked(ssrfSafeFetch)).toHaveBeenCalledWith(
      "https://arxiv.org/abs/1706.03762",
      expect.any(Number)
    );
  });

  it("handles versioned arxiv PDF URLs (e.g. 1706.03762v5)", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockHtmlResponse(`<meta property="og:title" content="BERT" />`)
    );

    await fetchPageMeta("https://arxiv.org/pdf/1810.04805v2");

    expect(vi.mocked(ssrfSafeFetch)).toHaveBeenCalledWith(
      "https://arxiv.org/abs/1810.04805v2",
      expect.any(Number)
    );
  });

  it("handles old-style arxiv subject/id URLs", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockHtmlResponse(`<meta property="og:title" content="Gauge Theory" />`)
    );

    await fetchPageMeta("https://arxiv.org/pdf/hep-th/0207032");

    expect(vi.mocked(ssrfSafeFetch)).toHaveBeenCalledWith(
      "https://arxiv.org/abs/hep-th/0207032",
      expect.any(Number)
    );
  });
});

// ── PDF metadata dict ────────────────────────────────────────────────────────

describe("fetchPageMeta — PDF metadata dict for .pdf URLs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("extracts title and author from PDF metadata dictionary", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockPdfResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    );
    vi.mocked(PDFDocument.load).mockResolvedValue({
      getTitle: () => "Deep Learning Paper",
      getAuthor: () => "Alice Smith; Bob Jones",
      getSubject: () => null,
    } as unknown as Awaited<ReturnType<typeof PDFDocument.load>>);

    const result = await fetchPageMeta("https://example.com/paper.pdf");

    expect(result.title).toBe("Deep Learning Paper");
    expect(result.excerpt).toContain("Alice Smith");
    expect(result.cover_url).toBeNull();
  });

  it("falls back to filename when PDF has no title in metadata dict", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockPdfResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    );
    vi.mocked(PDFDocument.load).mockResolvedValue({
      getTitle: () => null,
      getAuthor: () => null,
      getSubject: () => null,
    } as unknown as Awaited<ReturnType<typeof PDFDocument.load>>);

    const result = await fetchPageMeta("https://example.com/my-research-paper.pdf");

    expect(result.title).toBe("my research paper");
    expect(result.cover_url).toBeNull();
    expect(result.excerpt).toBe("");
  });

  it("falls back to hostname when PDF parse throws", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockPdfResponse(new Uint8Array([1, 2, 3]))
    );
    vi.mocked(PDFDocument.load).mockRejectedValue(new Error("invalid PDF"));

    const result = await fetchPageMeta("https://example.com/paper.pdf");

    expect(result.title).toBe("example.com");
    expect(result.excerpt).toBe("");
  });

  it("skips PDF parse when Content-Length exceeds 2 MB cap", async () => {
    const TEN_MB = 10 * 1024 * 1024;
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockPdfResponse(new Uint8Array(0), TEN_MB)
    );

    const result = await fetchPageMeta("https://example.com/big-paper.pdf");

    expect(result.title).toBe("big paper");
    expect(PDFDocument.load).not.toHaveBeenCalled();
  });
});

// ── regression: non-PDF URLs ─────────────────────────────────────────────────

describe("fetchPageMeta — non-PDF URLs unchanged", () => {
  beforeEach(() => vi.clearAllMocks());

  it("still extracts OG tags from regular web pages", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockHtmlResponse(`<html><head>
        <meta property="og:title" content="Example Article" />
        <meta property="og:description" content="An article about things." />
      </head></html>`)
    );

    const result = await fetchPageMeta("https://example.com/article");

    expect(result.title).toBe("Example Article");
    expect(result.excerpt).toBe("An article about things.");
    expect(PDFDocument.load).not.toHaveBeenCalled();
  });

  it("does not treat non-arxiv PDF-like paths as arxiv rewrites", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      mockHtmlResponse(`<meta property="og:title" content="Some Site" />`)
    );

    await fetchPageMeta("https://example.com/pdf/report");

    expect(vi.mocked(ssrfSafeFetch)).toHaveBeenCalledWith(
      "https://example.com/pdf/report",
      expect.any(Number)
    );
  });
});
