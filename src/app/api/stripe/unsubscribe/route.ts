import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getStripe, cancelSubscription } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Cancel the user's subscription. A non-paying trial (payment_status = 'acquired')
// cancels IMMEDIATELY → free now; a paying customer cancels at period end so access
// lasts the cycle they paid for. The DB payment_status flip flows back through the
// Stripe webhook (subscription.deleted / .updated), keeping one source of truth.
export const POST = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
  }

  const sub = await getSubscription(session.user.id);
  if (!sub?.stripe_subscription_id) {
    return NextResponse.json({ error: "No active subscription" }, { status: 400 });
  }

  const immediate = sub.payment_status === "acquired"; // trialing, not yet paid
  try {
    await cancelSubscription(stripe, sub.stripe_subscription_id, immediate);
  } catch (err) {
    logger.error("stripe.cancel_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "Could not cancel" }, { status: 502 });
  }

  logger.info("stripe.cancel", { immediate });
  return NextResponse.json({ ok: true, immediate });
});
