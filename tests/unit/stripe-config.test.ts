import { describe, it, expect } from "vitest";
import { stripeMode, productForKey, STRIPE_PRODUCTS } from "@/lib/stripe-config";

// The env's Stripe MODE (and thus which product) is inferred from the secret key
// itself (sk_live_* vs sk_test_*), so there's no separate per-env product var to
// keep in sync — prod keys resolve the live product, sandbox keys the test one.

describe("stripeMode", () => {
  it("detects live vs sandbox from the key prefix", () => {
    expect(stripeMode("sk_live_abc")).toBe("live");
    expect(stripeMode("rk_live_abc")).toBe("live");
    expect(stripeMode("sk_test_abc")).toBe("sandbox");
    expect(stripeMode("rk_test_abc")).toBe("sandbox");
  });

  it("is null for a missing or unrecognized key (never guesses)", () => {
    expect(stripeMode(undefined)).toBeNull();
    expect(stripeMode("")).toBeNull();
    expect(stripeMode("pk_live_abc")).toBeNull();
  });
});

describe("productForKey", () => {
  it("resolves the per-mode product id", () => {
    expect(productForKey("sk_live_x")).toBe(STRIPE_PRODUCTS.live);
    expect(productForKey("sk_test_x")).toBe(STRIPE_PRODUCTS.sandbox);
  });

  it("is null without a usable key", () => {
    expect(productForKey(undefined)).toBeNull();
  });

  it("pins the exact product ids", () => {
    expect(STRIPE_PRODUCTS.live).toBe("<stripe-live-product-id>");
    expect(STRIPE_PRODUCTS.sandbox).toBe("<stripe-sandbox-product-id>");
  });
});
