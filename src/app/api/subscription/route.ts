import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSubscription } from "@/lib/subscription-db";
import { deriveSubscription } from "@/lib/subscription";
import { getStripe } from "@/lib/stripe";
import { subscriptionPeriodInfo, type SubscriptionPeriodInfo } from "@/lib/stripe-status";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Status for the Settings → Subscription section: the derived tier + the raw
// payment_status (so Settings can label it) + whether an active subscription can be
// cancelled (a real Stripe sub in a live/trial/dunning state — NOT gift/none).
//
// When a Stripe subscription exists we ALSO read its live period state
// (cancel_at_period_end + current_period_end) so Settings can say "Renews {date}"
// vs "Cancellation scheduled — access until {date}" — without this, a successful
// Unsubscribe was indistinguishable from a failed one (the row stays `regular`
// until the period-end webhook; found in pairwise test J8). Not stored: the DB
// keeps only the payment primitives, and Settings is the sole reader of this.
// Best-effort: no key / a Stripe error degrades to the pre-existing shape.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const row = await getSubscription(session.user.id);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const state = deriveSubscription(row, Date.now());
  let cancelable =
    !!row.stripe_subscription_id &&
    (row.payment_status === "acquired" || row.payment_status === "regular" || row.payment_status === "failure");

  let period: SubscriptionPeriodInfo = { cancelAtPeriodEnd: false, periodEndsAt: null };
  const stripe = getStripe();
  if (stripe && row.stripe_subscription_id && cancelable) {
    try {
      const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
      // Structural cast: the helper reads current_period_end from wherever the
      // API version puts it (top-level today, item-level in newer versions) —
      // the SDK's SubscriptionItem type doesn't declare the newer field.
      period = subscriptionPeriodInfo(sub as unknown as Parameters<typeof subscriptionPeriodInfo>[0]);
    } catch (err) {
      logger.warn("stripe.retrieve_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  // A scheduled cancellation has no second action — hide Unsubscribe.
  if (period.cancelAtPeriodEnd) cancelable = false;

  return NextResponse.json({
    tier: state.tier,
    freeReason: state.freeReason ?? null,
    paymentStatus: row.payment_status,
    cancelable,
    trialEndsAt: row.trial_ends_at,
    cancelAtPeriodEnd: period.cancelAtPeriodEnd,
    periodEndsAt: period.periodEndsAt,
  });
});
