import { describe, it, expect } from "vitest";
import { shouldReload, resolveBuildId } from "@/lib/version-check";

describe("shouldReload (freshness — force a one-time reload onto a new deploy)", () => {
  it("reloads when the running build differs from the live build", () => {
    expect(shouldReload("dep_A", "dep_B", null)).toBe(true);
  });

  it("does NOT reload when the running build matches the live build", () => {
    expect(shouldReload("dep_A", "dep_A", null)).toBe(false);
  });

  it("never reloads when either id is missing (can't decide — stay put)", () => {
    expect(shouldReload(null, "dep_B", null)).toBe(false);
    expect(shouldReload("dep_A", null, null)).toBe(false);
    expect(shouldReload(undefined, undefined, null)).toBe(false);
  });

  it('never reloads in dev (the "dev" sentinel on either side)', () => {
    // Local/dev builds have no deploy id; a mismatch there is noise, not a new deploy.
    expect(shouldReload("dev", "dep_B", null)).toBe(false);
    expect(shouldReload("dep_A", "dev", null)).toBe(false);
  });

  it("does NOT reload twice for the same live build (loop guard)", () => {
    // We already reloaded for dep_B this session — a flaky /api/version must not
    // bounce the user in a loop.
    expect(shouldReload("dep_A", "dep_B", "dep_B")).toBe(false);
  });

  it("DOES reload again if a third, newer build appears after a prior reload", () => {
    expect(shouldReload("dep_A", "dep_C", "dep_B")).toBe(true);
  });
});

describe("resolveBuildId (server-side: report the live deployment id)", () => {
  it("prefers the runtime Vercel deployment id (the live deploy)", () => {
    expect(
      resolveBuildId({
        VERCEL_DEPLOYMENT_ID: "dpl_live",
        NEXT_PUBLIC_BUILD_ID: "dpl_built",
      })
    ).toBe("dpl_live");
  });

  it("falls back to the inlined build id, then the commit sha", () => {
    expect(
      resolveBuildId({ NEXT_PUBLIC_BUILD_ID: "dpl_built" })
    ).toBe("dpl_built");
    expect(
      resolveBuildId({ VERCEL_GIT_COMMIT_SHA: "abc123" })
    ).toBe("abc123");
  });

  it('reports "dev" when nothing is set (local)', () => {
    expect(resolveBuildId({})).toBe("dev");
  });
});
