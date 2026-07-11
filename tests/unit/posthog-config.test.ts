import { describe, it, expect } from "vitest";
import { resolvePosthogSettings } from "@/lib/posthog-config";

// The pure on/off + host decision shared by the client init and the server seam.
// Token-by-environment is NOT decided here (Vercel injects the right token per
// target) — this only gates and fills the host default.
describe("resolvePosthogSettings", () => {
  it("returns null when no key is set (PostHog off — the default)", () => {
    expect(resolvePosthogSettings({ key: undefined })).toBeNull();
    expect(resolvePosthogSettings({ key: "" })).toBeNull();
  });

  it("returns null when disabled=1, even with a key (the test kill-switch)", () => {
    expect(resolvePosthogSettings({ key: "phc_abc", disabled: "1" })).toBeNull();
  });

  it("defaults the host to PostHog US Cloud when none is given", () => {
    expect(resolvePosthogSettings({ key: "phc_abc" })).toEqual({
      key: "phc_abc",
      host: "https://us.i.posthog.com",
    });
  });

  it("honours an explicit host", () => {
    expect(resolvePosthogSettings({ key: "phc_abc", host: "https://eu.i.posthog.com" })).toEqual({
      key: "phc_abc",
      host: "https://eu.i.posthog.com",
    });
  });

  it("treats a disabled value other than '1' as enabled", () => {
    expect(resolvePosthogSettings({ key: "phc_abc", disabled: "0" })).not.toBeNull();
  });
});
