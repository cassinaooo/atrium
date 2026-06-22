import { describe, it, expect } from "vitest";
import { resolveAlignerUrl, tagUrl, alignerTag, ALIGNER_PATHS } from "../../scripts/resolve-aligner-url.mjs";

// The git-lineage aligner resolver (scripts/resolve-aligner-url.mjs) — the deterministic
// replacement for the racy branch-scoped ALIGNER_URL env var. Tests the pure decision +
// URL construction (the git gathering is a thin CLI wrapper exercised in CI).
const PROD = "https://aligner-uoyi226gda-uc.a.run.app";

describe("resolveAlignerUrl (git lineage → which aligner)", () => {
  it("invariant 1 & 3: aligner unchanged vs main → PROD aligner", () => {
    expect(resolveAlignerUrl({ prodUrl: PROD, alignerSha: "abc123def456", alignerOnMain: true })).toBe(PROD);
  });

  it("invariant 2: branch introduced an aligner change → its sha-tagged preview revision", () => {
    const url = resolveAlignerUrl({ prodUrl: PROD, alignerSha: "deadbeefcafe1234567", alignerOnMain: false });
    expect(url).toBe("https://sha-deadbeefcafe---aligner-uoyi226gda-uc.a.run.app");
  });

  it("falls back to prod when no aligner commit is found (defensive)", () => {
    expect(resolveAlignerUrl({ prodUrl: PROD, alignerSha: "", alignerOnMain: false })).toBe(PROD);
  });

  it("empty prod url → empty (feature off / not bootstrapped)", () => {
    expect(resolveAlignerUrl({ prodUrl: "", alignerSha: "x", alignerOnMain: false })).toBe("");
  });

  it("normalizes a trailing slash on the prod url", () => {
    expect(resolveAlignerUrl({ prodUrl: PROD + "/", alignerSha: "x", alignerOnMain: true })).toBe(PROD);
  });
});

describe("tag URL construction (Cloud Run <tag>---<root>)", () => {
  it("matches Cloud Run's existing tagged-URL format", () => {
    expect(tagUrl(PROD, "pr127")).toBe("https://pr127---aligner-uoyi226gda-uc.a.run.app");
  });

  it("is exactly reversible by aligner-client's tokenAudience() (strip <tag>--- → root)", () => {
    const tagged = resolveAlignerUrl({ prodUrl: PROD, alignerSha: "deadbeefcafe", alignerOnMain: false });
    const audience = tagged.replace(/^(https?:\/\/)[^./]*---/, "$1"); // == tokenAudience()
    expect(audience).toBe(PROD);
  });
});

describe("alignerTag", () => {
  it("is lowercase 12-hex, Cloud-Run-legal (≤63 chars, [a-z0-9-])", () => {
    const t = alignerTag("0123456789abcdef0000");
    expect(t).toBe("sha-0123456789ab");
    expect(t).toMatch(/^[a-z0-9-]{1,63}$/);
  });
});

describe("aligner-change detection scope", () => {
  it("is IMAGE-only (services/aligner) — what aligner.yml builds a preview revision for", () => {
    expect(ALIGNER_PATHS).toContain("services/aligner");
    // terraform/aligner.tf is EXCLUDED on purpose: a terraform change builds no preview
    // revision (it applies on merge), so requiring one would hard-block an infra-only preview.
    // An infra-only change resolves to the prod aligner instead.
    expect(ALIGNER_PATHS).not.toContain("terraform/aligner.tf");
    expect(ALIGNER_PATHS).not.toContain(".github/workflows/aligner.yml");
  });
});
