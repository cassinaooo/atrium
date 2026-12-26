import { describe, it, expect } from "vitest";
import { stripeMode, productForKey } from "@/lib/stripe-config";

// The env's Stripe MODE (and thus which product) is inferred from the secret key
// itself (sk_live_* vs sk_test_*), and product IDs come from environment variables.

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
  const env = {
    STRIPE_LIVE_PRODUCT_ID: "prod_live_example",
    STRIPE_SANDBOX_PRODUCT_ID: "prod_sandbox_example",
  };

  it("resolves the per-mode product id from env", () => {
    expect(productForKey("sk_live_x", env)).toBe("prod_live_example");
    expect(productForKey("sk_test_x", env)).toBe("prod_sandbox_example");
  });

  it("is null without a usable key or when env product id is unset", () => {
    expect(productForKey(undefined, env)).toBeNull();
    expect(productForKey("sk_live_x", {})).toBeNull();
    expect(productForKey("sk_test_x", {})).toBeNull();
  });
});
