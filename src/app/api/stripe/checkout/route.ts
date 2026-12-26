import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getStripe, getPriceId, ensureCustomer, createCheckoutSession } from "@/lib/stripe";
import { getSubscription, setStripeCustomerId } from "@/lib/subscription-db";
import { getUserProfile } from "@/lib/db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Start a subscription: get-or-create the Stripe Customer (so webhooks resolve the
// user), then open a hosted Checkout Session with the free trial. Returns the
// redirect URL for the client to send the browser to.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
  }

  const [profile, sub] = await Promise.all([
    getUserProfile(session.user.id),
    getSubscription(session.user.id),
  ]);
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const priceId = await getPriceId(stripe);
  if (!priceId) {
    logger.error("stripe.no_price", {});
    return NextResponse.json({ error: "No price configured" }, { status: 500 });
  }

  const customerId = await ensureCustomer(stripe, {
    existingId: sub?.stripe_customer_id ?? null,
    email: profile.email,
    googleId: session.user.id,
  });
  // Persist the customer id BEFORE checkout so the trial-start webhook resolves the
  // user even if the browser never returns to the success URL.
  if (customerId !== sub?.stripe_customer_id) {
    await setStripeCustomerId(session.user.id, customerId);
  }

  const origin = (process.env.NEXT_PUBLIC_APP_ORIGIN || new URL(req.url).origin).replace(/\/+$/, "");
  // One trial per user (owner ruling, pairwise bug #5): only a user who has
  // NEVER added a card (payment_status 'none') gets the free trial. A returning
  // 'unsubscribed' user re-subscribes with an immediate charge — otherwise
  // trial → cancel-unpaid → resubscribe loops into a free trial forever.
  // trialDays 0 rides the existing omit-trial_period_days path (trial-0 promos).
  const trialEligible = (sub?.payment_status ?? "none") === "none";
  const url = await createCheckoutSession(stripe, {
    customerId,
    priceId,
    trialDays: trialEligible ? sub?.trial_duration_days ?? 14 : 0,
    googleId: session.user.id,
    successUrl: `${origin}/app/settings?subscription=success`,
    cancelUrl: `${origin}/app/settings?subscription=cancelled`,
  });
  if (!url) return NextResponse.json({ error: "Could not start checkout" }, { status: 500 });

  return NextResponse.json({ url });
});
