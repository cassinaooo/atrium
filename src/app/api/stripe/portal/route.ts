import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getStripe, createPortalSession } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Open the hosted Stripe Billing Portal for the signed-in customer — the
// "Update card" action in Settings (shown in the dunning `failure` state,
// pairwise bug #6: we told the user to update their card and offered no way
// to do it). Card updates / invoice payment happen on Stripe's page; recovery
// flows back through the subscription webhooks. Returns the redirect URL.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
  }

  const sub = await getSubscription(session.user.id);
  if (!sub?.stripe_customer_id) {
    return NextResponse.json({ error: "No billing account" }, { status: 400 });
  }

  const origin = (process.env.NEXT_PUBLIC_APP_ORIGIN || new URL(req.url).origin).replace(/\/+$/, "");
  try {
    const url = await createPortalSession(stripe, {
      customerId: sub.stripe_customer_id,
      returnUrl: `${origin}/app/settings`,
    });
    if (!url) return NextResponse.json({ error: "Could not open billing portal" }, { status: 500 });
    logger.info("stripe.portal_opened", {});
    return NextResponse.json({ url });
  } catch (err) {
    logger.error("stripe.portal_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "Could not open billing portal" }, { status: 502 });
  }
});
