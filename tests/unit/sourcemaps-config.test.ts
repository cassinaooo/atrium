import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Source-map upload is wired via withSentryConfig, but it MUST stay gated on
// SENTRY_CI_AUTH_TOKEN so tokenless builds (local dev, CI, contributors without
// Sentry creds) get the plain config — unwrapped, no plugin, no upload. An
// accidental un-gating would change/slow every build and could fail CI. This
// guard fails if the wiring or the gate is dropped.
const CONFIG = readFileSync(resolve(__dirname, "../../next.config.ts"), "utf8");

describe("Sentry source-map upload (next.config.ts)", () => {
  it("wires withSentryConfig for build-time source-map upload", () => {
    expect(CONFIG).toMatch(/withSentryConfig\s*\(/);
  });

  it("gates the wrap on SENTRY_CI_AUTH_TOKEN (tokenless builds stay plain)", () => {
    // The export must branch on the token and fall back to the bare nextConfig.
    expect(CONFIG).toMatch(/process\.env\.SENTRY_CI_AUTH_TOKEN[\s\S]*\?[\s\S]*withSentryConfig/);
    expect(CONFIG).toMatch(/:\s*nextConfig/);
  });

  it("does not ship source maps to users (deletes after upload)", () => {
    expect(CONFIG).toMatch(/delete(?:SourcemapsAfterUpload)?:\s*true/);
  });
});
