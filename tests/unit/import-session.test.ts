import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  mintImportToken,
  verifyImportToken,
  ImportTokenError,
  IMPORT_TOKEN_TTL_MS,
} from "@/lib/import-session";

// The import token is a sealed HMAC credential DERIVED from the MCP OAuth
// connection: minted only over an authenticated MCP call, verified only by our
// own /api/agents/v1/import endpoint. Signed with the operator-provisioned
// MCP_AUTH_SECRET (no new secret).

const SECRET = "test-import-secret";

beforeEach(() => {
  vi.stubEnv("MCP_AUTH_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("mintImportToken / verifyImportToken", () => {
  it("round-trips the google id", () => {
    const { token, expiresAt } = mintImportToken("google-abc");
    expect(typeof token).toBe("string");
    // Expiry is an ISO string in the future, within the documented TTL.
    const ttl = new Date(expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(IMPORT_TOKEN_TTL_MS);

    const verified = verifyImportToken(token);
    expect(verified.googleId).toBe("google-abc");
  });

  it("carries an issued-at (iat) so the import route can bind to the connection generation", () => {
    const before = Date.now();
    const { token } = mintImportToken("google-abc");
    const after = Date.now();
    const { iat } = verifyImportToken(token);
    expect(iat).not.toBeNull();
    expect(iat!).toBeGreaterThanOrEqual(before);
    expect(iat!).toBeLessThanOrEqual(after);
  });

  it("verifies a legacy token with no iat (iat === null, live-connection fallback)", () => {
    // Simulate a token minted before iat existed: payload lacks `iat`.
    const legacyPayload = Buffer.from(
      JSON.stringify({ sub: "google-legacy", scope: "import", exp: Date.now() + 60_000 })
    ).toString("base64url");
    const sig = createHmac("sha256", SECRET).update(legacyPayload).digest("base64url");
    const token = `${legacyPayload}.${sig}`;
    const { googleId, iat } = verifyImportToken(token);
    expect(googleId).toBe("google-legacy");
    expect(iat).toBeNull();
  });

  it("rejects an expired token", () => {
    vi.useFakeTimers();
    const { token } = mintImportToken("g");
    vi.advanceTimersByTime(IMPORT_TOKEN_TTL_MS + 1_000);
    expect(() => verifyImportToken(token)).toThrow(ImportTokenError);
    expect(() => verifyImportToken(token)).toThrow(/expired/i);
  });

  it("rejects a tampered payload (signature mismatch)", () => {
    const { token } = mintImportToken("google-abc");
    const [payload, sig] = token.split(".");
    const forged = JSON.parse(Buffer.from(payload, "base64url").toString());
    forged.sub = "google-victim";
    const tampered =
      Buffer.from(JSON.stringify(forged)).toString("base64url") + "." + sig;
    expect(() => verifyImportToken(tampered)).toThrow(ImportTokenError);
  });

  it("rejects garbage tokens without throwing unexpected errors", () => {
    for (const junk of ["", "abc", "a.b.c", "%%%.###"]) {
      expect(() => verifyImportToken(junk)).toThrow(ImportTokenError);
    }
  });

  it("rejects a token signed with a different secret", () => {
    const { token } = mintImportToken("g");
    vi.stubEnv("MCP_AUTH_SECRET", "rotated-secret");
    expect(() => verifyImportToken(token)).toThrow(ImportTokenError);
  });

  it("refuses to mint without the signing secret", () => {
    vi.stubEnv("MCP_AUTH_SECRET", "");
    expect(() => mintImportToken("g")).toThrow(/MCP_AUTH_SECRET/);
  });
});
