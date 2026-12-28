// The Stripe product per environment. The MODE (and thus which product) is
// inferred from the secret key itself (sk_live_* / rk_live_* vs sk_test_* /
// rk_test_*), so callers never guess a mode. Product IDs come from environment
// variables (STRIPE_LIVE_PRODUCT_ID / STRIPE_SANDBOX_PRODUCT_ID) and are optional
// if the active recurring price is tagged with the `atrium_monthly` lookup_key.
// Pure + unit-tested; safe to import anywhere.

export type StripeMode = "live" | "sandbox";

/** Infer the Stripe mode from a secret/restricted key prefix. null when the key is
 *  missing or not a recognizable secret key (so callers never guess a mode). */
export function stripeMode(secretKey: string | undefined | null): StripeMode | null {
  if (!secretKey) return null;
  if (secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")) return "live";
  if (secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_")) return "sandbox";
  return null;
}

/** The optional product id to sell for a given secret key, or null when unset/unusable. */
export function productForKey(
  secretKey: string | undefined | null,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const mode = stripeMode(secretKey);
  if (!mode) return null;
  const id = mode === "live" ? env.STRIPE_LIVE_PRODUCT_ID : env.STRIPE_SANDBOX_PRODUCT_ID;
  return id?.trim() || null;
}
