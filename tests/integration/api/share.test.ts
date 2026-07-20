import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ createItem: vi.fn(), getTopPosition: vi.fn() }));
vi.mock("@/lib/fetch-meta", () => ({ fetchPageMeta: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ createDraft: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { createDraft } from "@/lib/snippets-db";
import { rateLimit } from "@/lib/rate-limit";
import { POST } from "@/app/api/share/route";

const MOCK_SESSION = { user: { id: "google-uid-abc" } };

function shareReq(fields: Record<string, string>): Request {
  const form = new URLSearchParams(fields);
  return new Request("http://localhost:3000/api/share", {
    method: "POST",
    body: form,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
}
const CTX = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getTopPosition).mockResolvedValue(-1);
  vi.mocked(createItem).mockResolvedValue({} as never);
  vi.mocked(fetchPageMeta).mockResolvedValue({
    title: "T",
    excerpt: "e",
    cover_url: null,
    favicon_url: null,
  });
  vi.mocked(createDraft).mockResolvedValue("draft-id-123");
  vi.mocked(rateLimit).mockReturnValue(true);
});

describe("POST /api/share — dispatch", () => {
  it("redirects to /login when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await POST(shareReq({ url: "https://example.com" }), CTX);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/login");
  });

  // The share target is a POST; redirects MUST be 303 See Other so the
  // browser/Android intent follows them with a GET. A 307 re-POSTs to GET-only
  // pages and 405s — that was the installed-PWA share crash.
  it("uses 303 (POST->GET) for every redirect outcome", async () => {
    const cases: Array<() => Promise<Response>> = [
      () => POST(shareReq({ url: "https://example.com/article" }), CTX), // reading list
      () => POST(shareReq({ text: "free text snippet" }), CTX), // snippet draft
      () => POST(shareReq({}), CTX), // empty
      () => POST(shareReq({ url: "http://localhost/x" }), CTX), // invalid (SSRF)
    ];
    for (const run of cases) {
      const res = await run();
      expect(res.status).toBe(303);
    }
  });

  it("a bare URL goes to the Reading List (creates a link item)", async () => {
    const res = await POST(shareReq({ url: "https://example.com/article" }), CTX);
    expect(createItem).toHaveBeenCalledOnce();
    expect(createDraft).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toMatch(/\/$|\/\?/);
    const arg = vi.mocked(createItem).mock.calls[0][1];
    expect(arg.type).toBe("link");
  });

  it("a bare URL arriving via the text field still goes to the Reading List", async () => {
    await POST(shareReq({ text: "https://example.com/article" }), CTX);
    expect(createItem).toHaveBeenCalledOnce();
    expect(createDraft).not.toHaveBeenCalled();
  });

  it("free text becomes a snippet draft and redirects to the editor", async () => {
    const res = await POST(shareReq({ text: "A thought worth keeping." }), CTX);
    expect(createDraft).toHaveBeenCalledOnce();
    expect(createItem).not.toHaveBeenCalled();
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/passages/new");
    expect(loc).toContain("draft=draft-id-123");
    const draftArg = vi.mocked(createDraft).mock.calls[0][1];
    expect(draftArg.body_markdown).toBe("A thought worth keeping.");
  });

  it("a selection plus a separate page url captures the source_url on the draft", async () => {
    await POST(
      shareReq({ text: "Highlighted passage.", url: "https://example.com/article" }),
      CTX
    );
    expect(createDraft).toHaveBeenCalledOnce();
    const draftArg = vi.mocked(createDraft).mock.calls[0][1];
    expect(draftArg.source_url).toBe("https://example.com/article");
    expect(draftArg.body_markdown).toBe("Highlighted passage.");
  });

  it("redirects home when nothing is shared", async () => {
    const res = await POST(shareReq({}), CTX);
    expect(createItem).not.toHaveBeenCalled();
    expect(createDraft).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
  });

  it("rate-limits shares", async () => {
    vi.mocked(rateLimit).mockReturnValueOnce(false);
    const res = await POST(shareReq({ text: "hello" }), CTX);
    expect(res.headers.get("location")).toContain("rate_limited");
    expect(createDraft).not.toHaveBeenCalled();
  });
});
