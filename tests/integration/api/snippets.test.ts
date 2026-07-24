import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({
  getSnippets: vi.fn(),
  getArchivedSnippets: vi.fn(),
  createSnippet: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { getSnippets, getArchivedSnippets, createSnippet } from "@/lib/snippets-db";
import { rateLimit } from "@/lib/rate-limit";
import { GET, POST } from "@/app/api/snippets/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "test@example.com" } };

const MOCK_SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: "550e8400-e29b-41d4-a716-446655440000",
  user_id: "user-uuid-123",
  title: "Hello world",
  body_markdown: "Hello world\n\nbody",
  speech_text: null,
  refined_markdown: null,
  refined_at: null,
  refine_prompt_version: null,
  raw_html: null,
  source_url: null,
  position: -1,
  collection_position: -1,
  archival_status: "active",
  origin: "user" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function req(body: unknown, url = "http://localhost:3000/api/snippets"): Request {
  return new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
const CTX = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippets).mockResolvedValue([MOCK_SNIPPET]);
  vi.mocked(getArchivedSnippets).mockResolvedValue([]);
  vi.mocked(createSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(rateLimit).mockReturnValue(true);
});

describe("GET /api/snippets", () => {
  it("returns active snippets", async () => {
    const res = await GET(new Request("http://localhost:3000/api/snippets"), CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.snippets).toHaveLength(1);
    expect(getSnippets).toHaveBeenCalledWith("google-uid-abc");
    // Each snippet carries the content-addressed audio version for the client.
    expect(json.snippets[0].audioVersion).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns archived snippets when status=archived", async () => {
    await GET(new Request("http://localhost:3000/api/snippets?status=archived"), CTX);
    expect(getArchivedSnippets).toHaveBeenCalledWith("google-uid-abc");
    expect(getSnippets).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(new Request("http://localhost:3000/api/snippets"), CTX);
    expect(res.status).toBe(401);
  });
});

describe("POST /api/snippets", () => {
  it("creates a snippet and returns 201", async () => {
    const res = await POST(req({ body_markdown: "Hello world\n\nbody" }), CTX);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.snippet).toMatchObject({ id: MOCK_SNIPPET.id });
    expect(createSnippet).toHaveBeenCalledOnce();
  });

  it("auto-suggests the title from the first line when title is omitted", async () => {
    await POST(req({ body_markdown: "# A Great Title\n\nthe body" }), CTX);
    const arg = vi.mocked(createSnippet).mock.calls[0][1];
    expect(arg.title).toBe("A Great Title");
  });

  it("uses the provided title when present", async () => {
    await POST(req({ title: "Custom", body_markdown: "first line" }), CTX);
    const arg = vi.mocked(createSnippet).mock.calls[0][1];
    expect(arg.title).toBe("Custom");
  });

  it("never forwards a client-supplied origin (server-set only — 'sample'/'agent' are minted server-side)", async () => {
    await POST(req({ body_markdown: "hello", origin: "sample" }), CTX);
    const arg = vi.mocked(createSnippet).mock.calls[0][1];
    expect(arg.origin).toBeUndefined();
  });

  it("preserves raw_html as the immutable archive", async () => {
    await POST(
      req({ body_markdown: "**hi**", raw_html: "<p><strong>hi</strong></p>" }),
      CTX
    );
    const arg = vi.mocked(createSnippet).mock.calls[0][1];
    expect(arg.raw_html).toBe("<p><strong>hi</strong></p>");
  });

  it("derives markdown from raw_html when body_markdown is empty", async () => {
    await POST(req({ raw_html: "<p><strong>bold</strong></p>" }), CTX);
    const arg = vi.mocked(createSnippet).mock.calls[0][1];
    expect(arg.body_markdown).toBe("**bold**");
  });

  it("400 when there is no content to save", async () => {
    const res = await POST(req({ title: "x" }), CTX);
    expect(res.status).toBe(400);
    expect(createSnippet).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await POST(req({ body_markdown: "hi" }), CTX);
    expect(res.status).toBe(401);
  });

  it("429 when rate limited", async () => {
    vi.mocked(rateLimit).mockReturnValueOnce(false);
    const res = await POST(req({ body_markdown: "hi" }), CTX);
    expect(res.status).toBe(429);
  });
});
