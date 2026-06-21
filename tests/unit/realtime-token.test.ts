import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { jwtVerify } from "jose";
import { mintRealtimeToken } from "@/lib/realtime-token";

const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";

describe("mintRealtimeToken", () => {
  const prev = process.env.SUPABASE_JWT_SECRET;
  beforeEach(() => {
    process.env.SUPABASE_JWT_SECRET = SECRET;
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.SUPABASE_JWT_SECRET;
    else process.env.SUPABASE_JWT_SECRET = prev;
  });

  it("returns null when no JWT secret is configured (graceful no-op)", async () => {
    delete process.env.SUPABASE_JWT_SECRET;
    expect(await mintRealtimeToken("user-123")).toBeNull();
  });

  it("mints an HS256 JWT verifiable with the Supabase JWT secret", async () => {
    const token = await mintRealtimeToken("user-123", { nowSeconds: 1000, ttlSeconds: 3600 });
    expect(typeof token).toBe("string");
    // Verify AS OF the mint instant (the token deliberately uses epoch 1000 for a
    // deterministic iat/exp; the real clock would see it as long expired).
    const { payload, protectedHeader } = await jwtVerify(token!, new TextEncoder().encode(SECRET), {
      currentDate: new Date(1000 * 1000),
    });
    expect(protectedHeader.alg).toBe("HS256");
    // Carries the google_id the RLS policy reads, plus the authenticated role.
    expect(payload.google_id).toBe("user-123");
    expect(payload.sub).toBe("user-123");
    expect(payload.role).toBe("authenticated");
    expect(payload.aud).toBe("authenticated");
    expect(payload.iat).toBe(1000);
    expect(payload.exp).toBe(1000 + 3600);
  });

  it("a token signed with the wrong secret does NOT verify", async () => {
    const token = await mintRealtimeToken("user-123");
    await expect(
      jwtVerify(token!, new TextEncoder().encode("the-wrong-secret-key-which-is-also-32-chars"))
    ).rejects.toBeTruthy();
  });
});
