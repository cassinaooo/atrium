import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserProfile: vi.fn(), updateUserName: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { getUserProfile, updateUserName } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { GET as rawGET, PATCH as rawPATCH } from "@/app/api/profile/route";

// These handlers are wrapped by withLogging, whose signature requires the
// (req, ctx) Next.js route context. This route ignores ctx, so inject a stub and
// keep the call sites terse (matches the CTX pattern used across the api tests).
const CTX = { params: Promise.resolve({}) };
const GET = (req: Request) => rawGET(req, CTX);
const PATCH = (req: Request) => rawPATCH(req, CTX);

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const PROFILE = { id: "u1", google_id: "google-uid-abc", email: "a@b.com", name: "Alice", avatar_url: null };

function patchReq(body: unknown): Request {
  return new Request("http://localhost:3000/api/profile", {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getUserProfile).mockResolvedValue(PROFILE as never);
  vi.mocked(updateUserName).mockResolvedValue(undefined);
});

describe("GET /api/profile", () => {
  it("returns the current profile", async () => {
    const res = await GET(new Request("http://localhost:3000/api/profile"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profile).toMatchObject({ name: "Alice", email: "a@b.com" });
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(new Request("http://localhost:3000/api/profile"));
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/profile", () => {
  it("updates the display name (trimmed)", async () => {
    const res = await PATCH(patchReq({ name: "  Alice Cooper  " }));
    expect(res.status).toBe(200);
    expect(updateUserName).toHaveBeenCalledWith("google-uid-abc", "Alice Cooper");
  });

  it("400 on an empty name", async () => {
    const res = await PATCH(patchReq({ name: "   " }));
    expect(res.status).toBe(400);
    expect(updateUserName).not.toHaveBeenCalled();
  });

  it("400 when name is missing", async () => {
    const res = await PATCH(patchReq({}));
    expect(res.status).toBe(400);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await PATCH(patchReq({ name: "X" }));
    expect(res.status).toBe(401);
  });

  it("429 when rate limited (and does not write)", async () => {
    vi.mocked(rateLimit).mockReturnValueOnce(false);
    const res = await PATCH(patchReq({ name: "Alice" }));
    expect(res.status).toBe(429);
    expect(updateUserName).not.toHaveBeenCalled();
  });
});
