import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type Stripe from "stripe";
import { getPriceId, resetStripePriceCache } from "@/lib/stripe";

// A minimal Stripe stand-in: prices.list returns the lookup_key match when
// `lookup_keys` is passed, else the product's newest active price.
function fakeStripe(byKey: string | null, byProduct: string | null): Stripe {
  return {
    prices: {
      list: vi.fn(async (params: { lookup_keys?: string[] }) =>
        params.lookup_keys
          ? { data: byKey ? [{ id: byKey }] : [] }
          : { data: byProduct ? [{ id: byProduct }] : [] },
      ),
    },
  } as unknown as Stripe;
}

describe("getPriceId price selection", () => {
  beforeEach(() => {
    resetStripePriceCache();
    // sk_test_ → sandbox mode → productForKey resolves to the sandbox product.
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_SANDBOX_PRODUCT_ID", "prod_sandbox_example");
  });
  afterEach(() => {
    resetStripePriceCache();
    vi.unstubAllEnvs();
  });

  it("prefers the price tagged with the atrium_monthly lookup_key", async () => {
    expect(await getPriceId(fakeStripe("price_tagged", "price_newest"))).toBe("price_tagged");
  });

  it("falls back to the newest active product price when no lookup_key match", async () => {
    expect(await getPriceId(fakeStripe(null, "price_newest"))).toBe("price_newest");
  });

  it("returns null when the product has no active price at all", async () => {
    expect(await getPriceId(fakeStripe(null, null))).toBeNull();
  });

  it("returns null (no product) when the secret key is absent", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    resetStripePriceCache();
    expect(await getPriceId(fakeStripe("price_tagged", "price_newest"))).toBeNull();
  });
});
