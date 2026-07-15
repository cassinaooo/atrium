import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSubscription } from "@/lib/subscription-db";
import { deriveSubscription } from "@/lib/subscription";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Status for the Settings → Subscription section: the derived tier + the raw
// payment_status (so Settings can label it) + whether an active subscription can be
// cancelled (a real Stripe sub in a live/trial/dunning state — NOT gift/none).
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const row = await getSubscription(session.user.id);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const state = deriveSubscription(row, Date.now());
  const cancelable =
    !!row.stripe_subscription_id &&
    (row.payment_status === "acquired" || row.payment_status === "regular" || row.payment_status === "failure");

  return NextResponse.json({
    tier: state.tier,
    freeReason: state.freeReason ?? null,
    paymentStatus: row.payment_status,
    cancelable,
    trialEndsAt: row.trial_ends_at,
  });
});
