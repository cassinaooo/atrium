// Server-ONLY Stripe client seam. Never import from a client bundle (pulls the
// stripe SDK + the secret key). Inert when STRIPE_SECRET_KEY is absent (local /
// pre-bootstrap / the Playwright build) so the app builds and runs with billing
// simply switched off — every helper returns null / no-ops, exactly like push.ts.
// Server-only (pulls the stripe SDK + secret key) — never import from a client bundle.
import Stripe from "stripe";
import { productForKey, stripeMode } from "./stripe-config";
import { isBillingDisabled } from "./subscription-access";

let cached: Stripe | null | undefined;

/** The shared Stripe client, or null when billing is disabled / no secret key is configured. */
export function getStripe(): Stripe | null {
  if (isBillingDisabled()) return null;
  if (cached !== undefined) return cached;
  const key = process.env.STRIPE_SECRET_KEY;
  cached = key ? new Stripe(key) : null;
  return cached;
}

// The recurring price is DISCOVERED from Stripe (never hard-coded), so a dashboard
// price change is picked up on the next cold start. Preferred selector is a stable
// lookup_key: set `atrium_monthly` on the live price and swaps become deterministic
// (make the new price, move the key, archive the old) and safe even if an extra
// price is left active. A multi-currency price (USD base + BRL via currency_options)
// carries the same lookup_key, so Checkout auto-presents the local currency with no
// code change. Falls back to the newest active price on the product if no key is set.
const PRICE_LOOKUP_KEY = "atrium_monthly";
let cachedPriceId: string | null | undefined;

/** Test-only: clear the memoised price so a fresh selection runs. */
export function resetStripePriceCache(): void {
  cachedPriceId = undefined;
}

/** The active recurring price id for the env's product, or null if none/unusable. */
export async function getPriceId(stripe: Stripe): Promise<string | null> {
  if (cachedPriceId !== undefined) return cachedPriceId;
  const mode = stripeMode(process.env.STRIPE_SECRET_KEY);
  if (!mode) return (cachedPriceId = null);
  // Prefer the price tagged with our stable lookup_key (unique among active prices).
  const tagged = await stripe.prices.list({ lookup_keys: [PRICE_LOOKUP_KEY], active: true, limit: 1 });
  if (tagged.data[0]) return (cachedPriceId = tagged.data[0].id);
  // Fallback: the newest active price on the configured product (if set).
  const product = productForKey(process.env.STRIPE_SECRET_KEY);
  if (!product) return (cachedPriceId = null);
  const anyActive = await stripe.prices.list({ product, active: true, limit: 1 });
  return (cachedPriceId = anyActive.data[0]?.id ?? null);
}

/** Get-or-create the Stripe Customer for a user, so its id can be stored BEFORE
 *  checkout (webhooks then resolve the user by it). */
export async function ensureCustomer(
  stripe: Stripe,
  opts: { existingId: string | null; email: string; googleId: string }
): Promise<string> {
  if (opts.existingId) return opts.existingId;
  const customer = await stripe.customers.create({
    email: opts.email,
    metadata: { google_id: opts.googleId },
  });
  return customer.id;
}

/** Create a subscription Checkout Session with the free trial (trial anchored to
 *  card-add = now + trial_duration_days). Returns the hosted redirect URL. */
export async function createCheckoutSession(
  stripe: Stripe,
  opts: {
    customerId: string;
    priceId: string;
    trialDays: number;
    googleId: string;
    successUrl: string;
    cancelUrl: string;
  }
): Promise<string | null> {
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: opts.customerId,
    line_items: [{ price: opts.priceId, quantity: 1 }],
    // trial 0 (a no-trial promo) = charge immediately at card-add. Stripe
    // REJECTS `trial_period_days: 0` — the field must be omitted entirely.
    ...(opts.trialDays > 0
      ? { subscription_data: { trial_period_days: opts.trialDays } }
      : {}),
    client_reference_id: opts.googleId,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
  });
  return session.url;
}

/** Hosted Billing Portal session — the "Update card" surface (dunning recovery,
 *  pairwise bug #6). Uses the account's default portal configuration; the
 *  customer updates their payment method / pays the open invoice there and
 *  Stripe's webhooks flow the recovery back as usual. */
export async function createPortalSession(
  stripe: Stripe,
  opts: { customerId: string; returnUrl: string }
): Promise<string | null> {
  const session = await stripe.billingPortal.sessions.create({
    customer: opts.customerId,
    return_url: opts.returnUrl,
  });
  return session.url;
}

/** Cancel a subscription. `immediate` (a non-paying trial cancel) ends it now;
 *  otherwise (a paying customer) cancel at period end so access lasts the cycle. */
export async function cancelSubscription(
  stripe: Stripe,
  subscriptionId: string,
  immediate: boolean
): Promise<void> {
  if (immediate) {
    await stripe.subscriptions.cancel(subscriptionId);
  } else {
    await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
  }
}

/** Verify + parse a webhook payload against the signing secret. Throws on a bad
 *  signature (the route returns 400). */
export function constructWebhookEvent(stripe: Stripe, payload: string | Buffer, signature: string): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
  return stripe.webhooks.constructEvent(payload, signature, secret);
}
