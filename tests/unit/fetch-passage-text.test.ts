import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchPassageText,
  PassageFetchError,
  MAX_PASSAGE_FETCH_BYTES,
} from "@/lib/fetch-passage-text";
import { ssrfSafeFetch } from "@/lib/ssrf-fetch";

// save_passages_from_urls deliberately accepts ONLY raw text/markdown — no
// HTML extraction (that's the unreliable general-crawler problem; agents have
// better extractors). HTML gets a teaching error pointing at save_passages.

vi.mock("@/lib/ssrf-fetch", () => ({ ssrfSafeFetch: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const response = (body: string, contentType: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": contentType } });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("fetchPassageText", () => {
  it("returns text/markdown bodies verbatim", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      response("# Title\n\nBody.", "text/markdown; charset=utf-8")
    );
    const { text } = await fetchPassageText("https://ex.com/ch1.md");
    expect(text).toBe("# Title\n\nBody.");
  });

  it("returns text/plain bodies verbatim", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(response("plain words", "text/plain"));
    const { text } = await fetchPassageText("https://ex.com/a.txt");
    expect(text).toBe("plain words");
  });

  it("rejects HTML with a teaching error that names save_passages", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(
      response("<html><body>hi</body></html>", "text/html; charset=utf-8")
    );
    await expect(fetchPassageText("https://ex.com/article")).rejects.toThrow(
      PassageFetchError
    );
    await expect(fetchPassageText("https://ex.com/article")).rejects.toThrow(
      /save_passages/
    );
  });

  it("rejects other non-text content types (pdf, json, octet-stream)", async () => {
    for (const ct of ["application/pdf", "application/json", "application/octet-stream"]) {
      vi.mocked(ssrfSafeFetch).mockResolvedValue(response("x", ct));
      await expect(fetchPassageText("https://ex.com/f")).rejects.toThrow(
        PassageFetchError
      );
    }
  });

  it("rejects non-2xx responses", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(response("nope", "text/plain", 404));
    await expect(fetchPassageText("https://ex.com/missing.md")).rejects.toThrow(
      PassageFetchError
    );
  });

  it("rejects bodies over the size cap", async () => {
    const big = "a".repeat(MAX_PASSAGE_FETCH_BYTES + 1);
    vi.mocked(ssrfSafeFetch).mockResolvedValue(response(big, "text/plain"));
    await expect(fetchPassageText("https://ex.com/huge.txt")).rejects.toThrow(
      PassageFetchError
    );
  });

  it("rejects an empty body", async () => {
    vi.mocked(ssrfSafeFetch).mockResolvedValue(response("   ", "text/plain"));
    await expect(fetchPassageText("https://ex.com/empty.txt")).rejects.toThrow(
      PassageFetchError
    );
  });

  it("wraps SSRF/network failures as PassageFetchError (caller-safe)", async () => {
    vi.mocked(ssrfSafeFetch).mockRejectedValue(
      new Error("Private or reserved IP addresses are not allowed")
    );
    await expect(fetchPassageText("http://169.254.169.254/x")).rejects.toThrow(
      PassageFetchError
    );
  });
});
