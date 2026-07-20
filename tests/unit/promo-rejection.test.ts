import { describe, it, expect } from "vitest";
import { classifyPromoRejection, type PromoLiveness } from "@/lib/attribution";
import { promoNoticeCopy } from "@/lib/promo-notice-copy";

const NOW = Date.parse("2026-07-20T12:00:00.000Z");
const live: PromoLiveness = {
  found: true, codeDisabled: false, promoDisabled: false,
  expiresAt: null, maxRedemptions: null, redeemedCount: 0,
};

describe("classifyPromoRejection", () => {
  it("returns null for a live code (no rejection)", () => {
    expect(classifyPromoRejection(live, NOW)).toBeNull();
  });
  it("not_found when the code doesn't exist", () => {
    expect(classifyPromoRejection(null, NOW)).toBe("not_found");
    expect(classifyPromoRejection({ ...live, found: false }, NOW)).toBe("not_found");
  });
  it("disabled for a disabled code OR a disabled promo", () => {
    expect(classifyPromoRejection({ ...live, codeDisabled: true }, NOW)).toBe("disabled");
    expect(classifyPromoRejection({ ...live, promoDisabled: true }, NOW)).toBe("disabled");
  });
  it("expired when expires_at is in the past (boundary inclusive)", () => {
    expect(classifyPromoRejection({ ...live, expiresAt: "2026-07-20T11:59:59.000Z" }, NOW)).toBe("expired");
    expect(classifyPromoRejection({ ...live, expiresAt: new Date(NOW).toISOString() }, NOW)).toBe("expired");
    expect(classifyPromoRejection({ ...live, expiresAt: "2026-07-20T12:00:01.000Z" }, NOW)).toBeNull();
  });
  it("capped when redeemed_count has reached max_redemptions", () => {
    expect(classifyPromoRejection({ ...live, maxRedemptions: 1, redeemedCount: 1 }, NOW)).toBe("capped");
    expect(classifyPromoRejection({ ...live, maxRedemptions: 2, redeemedCount: 1 }, NOW)).toBeNull();
  });
  it("precedence: disabled beats expired beats capped", () => {
    const all: PromoLiveness = {
      found: true, codeDisabled: false, promoDisabled: true,
      expiresAt: "2020-01-01T00:00:00.000Z", maxRedemptions: 1, redeemedCount: 1,
    };
    expect(classifyPromoRejection(all, NOW)).toBe("disabled");
  });
});

describe("promoNoticeCopy", () => {
  it("gives a distinct title per reason and upper-cases the code", () => {
    expect(promoNoticeCopy("welcome30", "expired").title).toBe("Promo expired");
    expect(promoNoticeCopy("welcome30", "expired").message).toContain("WELCOME30");
    expect(promoNoticeCopy("x", "capped").title).toBe("Promo fully claimed");
    expect(promoNoticeCopy("x", "disabled").title).toBe("Promo no longer active");
    expect(promoNoticeCopy("x", "not_found").title).toBe("Code not recognized");
  });
});
