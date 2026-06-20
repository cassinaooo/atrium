import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { jwtVerify } from "jose";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { GET as rawGET } from "@/app/api/realtime/token/route";

const CTX = { params: Promise.resolve({}) };
const GET = () => rawGET(new Request("http://localhost:3000/api/realtime/token"), CTX);
const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";
const prev = process.env.SUPABASE_JWT_SECRET;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPABASE_JWT_SECRET = SECRET;
  vi.mocked(auth).mockResolvedValue({ user: { id: "google-uid-abc" } } as never);
});
afterEach(() => {
  if (prev === undefined) delete process.env.SUPABASE_JWT_SECRET;
  else process.env.SUPABASE_JWT_SECRET = prev;
});

describe("GET /api/realtime/token", () => {
  it("401s when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET()).status).toBe(401);
  });

  it("returns a JWT scoped to the signed-in user (carries their google_id)", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const { token } = (await res.json()) as { token: string };
    const { payload } = await jwtVerify(token, new TextEncoder().encode(SECRET));
    expect(payload.google_id).toBe("google-uid-abc");
    expect(payload.role).toBe("authenticated");
  });

  it("204s (no realtime, stay on the poll) when no JWT secret is configured", async () => {
    delete process.env.SUPABASE_JWT_SECRET;
    expect((await GET()).status).toBe(204);
  });
});
