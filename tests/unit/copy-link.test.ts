import { describe, it, expect } from "vitest";
import {
  COPY_LINK_ORIGIN,
  buildCopyLinkUrl,
  mintReferralCode,
  REFERRAL_CODE_LENGTH,
} from "@/lib/copy-link";
import { extractAttribution } from "@/lib/attribution";

// The copied link is the canonical apex share URL: short (/i/<short>, no
// /app), and carrying the sharer's referrer so driven signups attribute to
// them through the existing pipeline.
describe("buildCopyLinkUrl", () => {
  it("builds the apex /i short link with share attribution params", () => {
    const url = buildCopyLinkUrl("abc1234", "k9m2x7pq");
    expect(url).toBe(
      `${COPY_LINK_ORIGIN}/i/abc1234?utm_source=share&utm_medium=copy_link&ref=k9m2x7pq`
    );
  });

  it("omits ref when the sharer has no code", () => {
    const url = buildCopyLinkUrl("abc1234", null);
    expect(url).toBe(`${COPY_LINK_ORIGIN}/i/abc1234?utm_source=share&utm_medium=copy_link`);
  });

  it("round-trips through the attribution pipeline's extractor", () => {
    // Prove the pipeline parses exactly what we build — this is the contract
    // that makes copied-link signups attribute to the sharer.
    const url = new URL(buildCopyLinkUrl("abc1234", "k9m2x7pq"));
    const attr = extractAttribution(url.searchParams, url.pathname, Date.now());
    expect(attr).toMatchObject({
      utm_source: "share",
      utm_medium: "copy_link",
      ref: "k9m2x7pq",
    });
  });
});

describe("mintReferralCode", () => {
  it("mints lowercase alphanumeric codes of the fixed length", () => {
    for (let i = 0; i < 50; i++) {
      const code = mintReferralCode();
      expect(code).toMatch(new RegExp(`^[a-z0-9]{${REFERRAL_CODE_LENGTH}}$`));
      // referral_codes has CHECK (code = lower(code)) — the mint must satisfy it.
      expect(code).toBe(code.toLowerCase());
    }
  });

  it("mints distinct codes", () => {
    const codes = new Set(Array.from({ length: 50 }, () => mintReferralCode()));
    expect(codes.size).toBe(50);
  });
});
