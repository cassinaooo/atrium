import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/shares-db", () => ({ getShareTitleByShortId: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { getShareTitleByShortId } from "@/lib/shares-db";
import { GET } from "@/app/api/share-title/route";

// The route reads req.nextUrl — build a NextRequest for fidelity.
import { NextRequest } from "next/server";
function nreq(path: string, ip = "10.0.0.1"): NextRequest {
  return new NextRequest(`https://atriumreader.com/app/api/share-title${path}`, {
    headers: { "x-forwarded-for": ip },
  });
}

const mockTitle = vi.mocked(getShareTitleByShortId);

describe("GET /api/share-title", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the title for a valid, known short id", async () => {
    mockTitle.mockResolvedValue("On Attention");
    const res = await GET(nreq("?i=kx7Qm2p"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ title: "On Attention" });
    expect(res.headers.get("cache-control")).toContain("max-age=300");
    expect(mockTitle).toHaveBeenCalledWith("kx7Qm2p");
  });

  it("404s a well-formed but unknown short id", async () => {
    mockTitle.mockResolvedValue(null);
    const res = await GET(nreq("?i=zzzzzzz"), { params: Promise.resolve({}) });
    expect(res.status).toBe(404);
    expect(mockTitle).toHaveBeenCalledOnce();
  });

  it("400s a malformed id WITHOUT touching the DB (cheap reject)", async () => {
    const res = await GET(nreq("?i=not-a-valid-id"), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
    expect(mockTitle).not.toHaveBeenCalled();
  });

  it("400s a missing id without a DB call", async () => {
    const res = await GET(nreq(""), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
    expect(mockTitle).not.toHaveBeenCalled();
  });

  it("rate-limits a flood from one IP (429)", async () => {
    mockTitle.mockResolvedValue("T");
    let last = 200;
    for (let i = 0; i < 65; i++) {
      const res = await GET(nreq("?i=kx7Qm2p", "203.0.113.9"), { params: Promise.resolve({}) });
      last = res.status;
    }
    expect(last).toBe(429);
  });
});
