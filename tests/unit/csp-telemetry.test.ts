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

describe("CSP allows telemetry egress (Sentry)", () => {
  it("has a connect-src directive", () => {
    expect(connectSrc).not.toBe("");
  });

  it("allows Sentry ingest (errors + structured logs)", () => {
    expect(connectSrc).toMatch(/\*\.sentry\.io/);
  });

  it("still allows same-origin and Supabase HTTP (no regression)", () => {
    expect(connectSrc).toMatch(/'self'/);
    expect(connectSrc).toMatch(/https:\/\/\*\.supabase\.co/);
  });

  it("allows the Supabase Realtime WebSocket (wss) — distinct scheme from https", () => {
    // The Realtime socket (wss://<ref>.supabase.co/realtime/v1/websocket) is NOT
    // covered by the https grant; without wss the browser blocks it with
    // "channel error: transport failure" (streaming alignment delivery dies).
    expect(connectSrc).toMatch(/wss:\/\/\*\.supabase\.co/);
  });
});
