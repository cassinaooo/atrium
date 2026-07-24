import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Item } from "@/lib/db";

// vi.mock calls are hoisted before all imports by Vitest's transformer.
// They must appear at the top level of the module.

vi.mock("@/auth", () => ({
  auth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  createItem: vi.fn(),
  getTopPosition: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: vi.fn().mockReturnValue(true),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/fetch-meta", () => ({
  fetchPageMeta: vi.fn(),
}));

// Imports resolved after mocks are registered
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { rateLimit } from "@/lib/rate-limit";
import { POST } from "@/app/api/items/link/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "test@example.com" } };

const MOCK_ITEM: Item = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: "550e8400-e29b-41d4-a716-446655440000",
  user_id: "user-uuid-123",
  type: "link",
  url: "https://example.com",
  title: "Example Domain",
  cover_url: null,
  favicon_url: "https://example.com/favicon.ico",
  excerpt: "",
  content_html: null,
  position: -1,
  collection_position: -1,
  is_read: false,
  archival_status: "active",
  origin: "user" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function makeRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/items/link", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const CTX = { params: Promise.resolve({}) };

describe("POST /api/items/link", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(MOCK_SESSION as ReturnType<typeof auth> extends Promise<infer T> ? T : never);
    vi.mocked(getTopPosition).mockResolvedValue(-1);
    vi.mocked(createItem).mockResolvedValue(MOCK_ITEM);
    vi.mocked(fetchPageMeta).mockResolvedValue({
      title: "Server Og Title",
      cover_url: "https://cdn.example.com/og.jpg",
      favicon_url: "https://example.com/favicon.ico",
      excerpt: "Server og description",
    });
  });

  it("creates a link item and returns 201 with the item", async () => {
    const res = await POST(makeRequest({ url: "https://example.com" }), CTX);
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.item).toMatchObject({ url: "https://example.com", type: "link" });
    expect(createItem).toHaveBeenCalledOnce();
    // Assert on the payload the ROUTE built (createItem's args), not the echoed
    // mock return — otherwise the test passes regardless of what the route sends.
    expect(vi.mocked(createItem).mock.calls[0][1]).toMatchObject({
      type: "link",
      url: "https://example.com",
      title: "Server Og Title",
      is_read: false,
      archival_status: "active",
    });
  });

  it("never forwards a client-supplied origin (server-set only — 'agent' is minted by the MCP path)", async () => {
    await POST(makeRequest({ url: "https://example.com", origin: "agent" }), CTX);
    expect(vi.mocked(createItem).mock.calls[0][1].origin).toBeUndefined();
  });

  it("returns 401 when the user is not authenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);

    const res = await POST(makeRequest({ url: "https://example.com" }), CTX);

    expect(res.status).toBe(401);
    expect(createItem).not.toHaveBeenCalled();
  });

  it("returns 429 when rate limited (and does not create)", async () => {
    vi.mocked(rateLimit).mockReturnValueOnce(false);

    const res = await POST(makeRequest({ url: "https://example.com" }), CTX);

    expect(res.status).toBe(429);
    expect(createItem).not.toHaveBeenCalled();
  });

  it("returns 400 when url is missing", async () => {
    const res = await POST(makeRequest({}), CTX);

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/url/i);
  });

  it("returns 400 for a private IP (SSRF guard)", async () => {
    const res = await POST(makeRequest({ url: "http://192.168.1.1/admin" }), CTX);

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/private/i);
  });

  it("returns 400 for a localhost URL (SSRF guard)", async () => {
    const res = await POST(makeRequest({ url: "http://localhost/internal" }), CTX);

    expect(res.status).toBe(400);
  });

  // --- server-side metadata enrichment ---

  it("populates title from server-fetched og:title", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("Server Og Title");
  });

  it("populates cover_url from server-fetched og:image", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].cover_url).toBe("https://cdn.example.com/og.jpg");
  });

  it("populates excerpt from server-fetched og:description", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].excerpt).toBe("Server og description");
  });

  it("falls back to hostname when server meta fetch fails", async () => {
    vi.mocked(fetchPageMeta).mockRejectedValueOnce(new Error("fetch failed"));

    const res = await POST(makeRequest({ url: "https://example.com" }), CTX);

    expect(res.status).toBe(201);
    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("example.com");
    expect(call[1].cover_url).toBeNull();
    expect(call[1].excerpt).toBe("");
  });

  it("stores content_html as null (no client extraction)", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].content_html).toBeNull();
  });
});
