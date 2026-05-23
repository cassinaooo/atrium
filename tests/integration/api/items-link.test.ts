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
import { POST } from "@/app/api/items/link/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "test@example.com" } };

const MOCK_ITEM: Item = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  user_id: "user-uuid-123",
  type: "link",
  url: "https://example.com",
  title: "Example Domain",
  cover_url: null,
  excerpt: "",
  content_html: "",
  file_path: null,
  position: -1,
  is_read: false,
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
      excerpt: "Server og description",
    });
  });

  it("creates a link item and returns 201 with the item", async () => {
    const res = await POST(makeRequest({ url: "https://example.com", title: "Example Domain" }), CTX);
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.item).toMatchObject({ url: "https://example.com", type: "link" });
    expect(createItem).toHaveBeenCalledOnce();
  });

  it("returns 401 when the user is not authenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null);

    const res = await POST(makeRequest({ url: "https://example.com" }), CTX);

    expect(res.status).toBe(401);
    expect(createItem).not.toHaveBeenCalled();
  });

  it("returns 400 when url is missing", async () => {
    const res = await POST(makeRequest({ title: "No URL" }), CTX);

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

  it("strips a non-HTTPS cover_url and falls back to server og:image", async () => {
    await POST(
      makeRequest({ url: "https://example.com", cover_url: "http://insecure.example.com/img.jpg" }),
      CTX
    );

    const call = vi.mocked(createItem).mock.calls[0];
    // Client HTTP cover_url is rejected; server og:image is used as fallback
    expect(call[1].cover_url).toBe("https://cdn.example.com/og.jpg");
  });

  it("accepts a valid HTTPS cover_url", async () => {
    await POST(
      makeRequest({ url: "https://example.com", cover_url: "https://cdn.example.com/img.jpg" }),
      CTX
    );

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].cover_url).toBe("https://cdn.example.com/img.jpg");
  });

  // --- server-side metadata enrichment ---

  it("uses server-fetched og:title when client provides no title", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("Server Og Title");
  });

  it("uses server-fetched og:title when client title is the hostname fallback", async () => {
    await POST(makeRequest({ url: "https://example.com", title: "example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("Server Og Title");
  });

  it("uses server-fetched og:image as cover_url when client provides none", async () => {
    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].cover_url).toBe("https://cdn.example.com/og.jpg");
  });

  it("still creates item when server meta fetch fails (graceful fallback)", async () => {
    vi.mocked(fetchPageMeta).mockRejectedValueOnce(new Error("fetch failed"));

    const res = await POST(
      makeRequest({ url: "https://example.com", title: "My Article" }),
      CTX
    );

    expect(res.status).toBe(201);
    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("My Article");
  });

  it("falls back to hostname when both client and server provide no title", async () => {
    vi.mocked(fetchPageMeta).mockRejectedValueOnce(new Error("fetch failed"));

    await POST(makeRequest({ url: "https://example.com" }), CTX);

    const call = vi.mocked(createItem).mock.calls[0];
    expect(call[1].title).toBe("example.com");
  });
});
