import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/shares-db", () => ({
  createLinkShare: vi.fn(),
  getOrCreateReferralCode: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { createLinkShare, getOrCreateReferralCode } from "@/lib/shares-db";
import { rateLimit } from "@/lib/rate-limit";
import { POST } from "@/app/api/shares/link/route";
import { COPY_LINK_ORIGIN } from "@/lib/copy-link";

const NO_CTX = { params: Promise.resolve({}) };

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "ana@example.com" } };

function jsonReq(body: unknown): Request {
  return new Request("http://localhost:3000/api/shares/link", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(rateLimit).mockReturnValue(true);
  vi.mocked(createLinkShare).mockResolvedValue({ ok: true, shortId: "abc1234" });
  vi.mocked(getOrCreateReferralCode).mockResolvedValue("k9m2x7pq");
});

describe("POST /api/shares/link", () => {
  it("creates a link share and returns the full copied URL", async () => {
    const res = await POST(jsonReq({ item_type: "snippet", item_id: "row-1" }), NO_CTX);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe(
      `${COPY_LINK_ORIGIN}/i/abc1234?utm_source=share&utm_medium=copy_link&ref=k9m2x7pq`
    );
    // The share is created scoped to the session user — the ONLY authz layer.
    expect(vi.mocked(createLinkShare)).toHaveBeenCalledWith("google-uid-abc", {
      itemType: "snippet",
      itemId: "row-1",
    });
    expect(vi.mocked(getOrCreateReferralCode)).toHaveBeenCalledWith("google-uid-abc");
  });

  it("still returns a link when ref-code minting fails (best-effort ref)", async () => {
    vi.mocked(getOrCreateReferralCode).mockRejectedValue(new Error("db down"));
    const res = await POST(jsonReq({ item_type: "snippet", item_id: "row-1" }), NO_CTX);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe(`${COPY_LINK_ORIGIN}/i/abc1234?utm_source=share&utm_medium=copy_link`);
  });

  it("401s without a session", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await POST(jsonReq({ item_type: "snippet", item_id: "row-1" }), NO_CTX);
    expect(res.status).toBe(401);
    expect(vi.mocked(createLinkShare)).not.toHaveBeenCalled();
  });

  it("400s on an invalid item_type", async () => {
    const res = await POST(jsonReq({ item_type: "nonsense", item_id: "row-1" }), NO_CTX);
    expect(res.status).toBe(400);
    expect(vi.mocked(createLinkShare)).not.toHaveBeenCalled();
  });

  it("404s when the item is not owned by the sender", async () => {
    vi.mocked(createLinkShare).mockResolvedValue({ ok: false, error: "not_found" });
    const res = await POST(jsonReq({ item_type: "snippet", item_id: "someone-elses" }), NO_CTX);
    expect(res.status).toBe(404);
  });

  it("429s when rate limited", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await POST(jsonReq({ item_type: "snippet", item_id: "row-1" }), NO_CTX);
    expect(res.status).toBe(429);
  });
});
