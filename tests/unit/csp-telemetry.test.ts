import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Telemetry egress is direct-to-Sentry, so the CSP MUST allow the Sentry ingest
// host in connect-src — otherwise the SDK is silently blocked in the browser
// (prod included), the exact failure mode that bit MSE/blob: audio. This guard
// fails the build if a future CSP edit drops that grant.
const CONFIG = readFileSync(resolve(__dirname, "../../next.config.ts"), "utf8");

// Pull the connect-src directive out of the CSP array so we assert the hosts are
// actually in connect-src, not merely mentioned somewhere in the file.
const connectSrc = CONFIG.match(/"connect-src[^"]*"/)?.[0] ?? "";
const formAction = CONFIG.match(/"form-action[^"]*"/)?.[0] ?? "";

describe("CSP allows telemetry egress (Sentry)", () => {
  it("has a connect-src directive", () => {
    expect(connectSrc).not.toBe("");
  });

  it("allows Sentry ingest (errors + structured logs)", () => {
    expect(connectSrc).toMatch(/\*\.sentry\.io/);
  });

  it("allows PostHog ingest (product analytics) — direct-to-vendor egress", () => {
    // PostHog capture is direct to *.posthog.com; without this grant the browser
    // silently blocks it (prod included), the same silent-failure class as Sentry.
    expect(connectSrc).toMatch(/\*\.posthog\.com/);
  });

  it("still allows same-origin and Supabase HTTP (no regression)", () => {
    expect(connectSrc).toMatch(/'self'/);
    expect(connectSrc).toMatch(/https:\/\/\*\.supabase\.co/);
  });

  it("form-action allows https: so the OAuth consent redirect to client callbacks isn't blocked", () => {
    // The MCP connector's consent form (/app/api/oauth/authorize) 302-redirects to
    // the registered client's callback (e.g. https://claude.ai/api/mcp/auth_callback).
    // Browsers enforce form-action across that redirect; a strict 'self' blocks it and
    // the browser hangs after "Allow" (no auth code reaches the assistant). Keep https:.
    expect(formAction).toMatch(/'self'/);
    expect(formAction).toMatch(/\bhttps:/);
  });

  it("does NOT grant the Supabase Realtime WebSocket (wss) — retired with the marker stream", () => {
    // The client marker stream (same-origin /clip/markers fetch) replaced Supabase
    // Realtime (PR5), so no browser opens wss://<ref>.supabase.co/realtime/v1/websocket.
    // The grant was dropped to keep connect-src minimal; this guards against it creeping
    // back. (Re-add only if a real wss client returns.)
    expect(connectSrc).not.toMatch(/wss:/);
  });
});
