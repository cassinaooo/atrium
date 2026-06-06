import { describe, it, expect } from "vitest";
import { resolveSentrySettings } from "@/lib/sentry-config";

// The "should Sentry init, and as which environment?" decision, factored out of
// the instrumentation entry files so it's unit-testable. Callers pass already-
// resolved env values (NEXT_PUBLIC_* must be referenced directly at the call site
// for Next to inline them into the client bundle — a helper that reads an env
// object would NOT get inlined), and this returns the init settings or null.

describe("resolveSentrySettings", () => {
  it("returns null without a DSN (unconfigured → no-op)", () => {
    expect(resolveSentrySettings({ dsn: undefined, nodeEnv: "development" })).toBeNull();
    expect(resolveSentrySettings({ dsn: "", nodeEnv: "development" })).toBeNull();
  });

  it("returns null when explicitly disabled (automated tests)", () => {
    expect(
      resolveSentrySettings({ dsn: "https://k@o0.ingest.sentry.io/1", disabled: "1", nodeEnv: "development" })
    ).toBeNull();
  });

  it("tags local dev as the 'development' environment", () => {
    expect(resolveSentrySettings({ dsn: "https://k@o0.ingest.sentry.io/1", nodeEnv: "development" })).toEqual({
      dsn: "https://k@o0.ingest.sentry.io/1",
      environment: "development",
    });
  });

  it("prefers the deploy environment (Vercel) over NODE_ENV", () => {
    expect(
      resolveSentrySettings({ dsn: "d", vercelEnv: "preview", nodeEnv: "production" })
    ).toMatchObject({ environment: "preview" });
    expect(
      resolveSentrySettings({ dsn: "d", vercelEnv: "production", nodeEnv: "production" })
    ).toMatchObject({ environment: "production" });
  });

  it("lets an explicit override win (e.g. a named per-developer env)", () => {
    expect(
      resolveSentrySettings({ dsn: "d", environment: "willian-local", vercelEnv: "production", nodeEnv: "production" })
    ).toMatchObject({ environment: "willian-local" });
  });

  it("falls back to 'development' when nothing is set", () => {
    expect(resolveSentrySettings({ dsn: "d" })).toMatchObject({ environment: "development" });
  });
});
