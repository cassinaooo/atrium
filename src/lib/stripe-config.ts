// The Stripe product per environment. The MODE (and thus which product) is
// inferred from the secret key itself (sk_live_* / rk_live_* vs sk_test_* /
// rk_test_*), so we don't carry a separate per-env product var that could drift
// out of sync with the key. Pure + unit-tested; safe to import anywhere.

export const STRIPE_PRODUCTS = {
  live: "<stripe-live-product-id>",
  sandbox: "<stripe-sandbox-product-id>",
} as const;

export type StripeMode = keyof typeof STRIPE_PRODUCTS;

/** Infer the Stripe mode from a secret/restricted key prefix. null when the key is
 *  missing or not a recognizable secret key (so callers never guess a mode). */
export function stripeMode(secretKey: string | undefined | null): StripeMode | null {
  if (!secretKey) return null;
  if (secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")) return "live";
  if (secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_")) return "sandbox";
  return null;
}

/** The product id to sell for a given secret key, or null if the key is unusable. */
export function productForKey(secretKey: string | undefined | null): string | null {
  const mode = stripeMode(secretKey);
  return mode ? STRIPE_PRODUCTS[mode] : null;
}
