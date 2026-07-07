import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Auth } from "@auth/core";
import { authConfig } from "@/auth.config";

// provisionUser would run in the signIn callback, but the OAuth state check fails
// long before that — mock it so the module graph stays self-contained either way.
vi.mock("@/lib/provision-user", () => ({ provisionUser: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// We drive the real @auth/core engine (the exact engine NextAuth() wraps) with OUR
// authConfig, so this asserts the behaviour our app actually ships: a callback
// failure must redirect to a friendly page, never 500. `trustHost`/`secret` are the
// only bits NextAuth() injects for us at the framework layer, so we add them here.
const cfg = {
  ...authConfig,
  // The two bits NextAuth() injects at the framework layer (trusting the
  // deployment host + a secret); basePath now ships IN authConfig itself
  // (/app/api/auth — the app lives under the /app base path), so the engine
  // parses the callback route exactly the way the shipped app does.
  secret: "test-secret-must-be-at-least-32-characters-pad",
  trustHost: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_GOOGLE_ID = "test-google-id";
  process.env.AUTH_GOOGLE_SECRET = "test-google-secret";
});
afterEach(() => {
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
});

describe("OAuth callback with a missing/invalid state cookie", () => {
  it("redirects to /login (graceful), NOT a 500", async () => {
    // No PKCE/state/nonce cookies → @auth/core throws InvalidCheck. Before the
    // fix this routed to the built-in /api/auth/error page, which 500s in prod.
    const req = new Request(
      // NB: Next strips the /app basePath before the handler — the engine sees /api/auth/*.
      "http://localhost:3000/api/auth/callback/google?code=abc&state=stale-state",
      { method: "GET" }
    );
    const res = await Auth(req, cfg);

    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    const location = res.headers.get("Location") ?? "";
    expect(location).toContain("/app/login");
    expect(location).toContain("error=");
  });

  it("routes the error to OUR page (pages.error), not the default /api/auth/error", () => {
    // The config-level guarantee that the redirect above can never land on the
    // 500-ing built-in error page.
    expect(authConfig.pages?.error).toBe("/app/login");
  });
});
