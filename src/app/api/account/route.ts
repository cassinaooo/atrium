import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { deleteAccount } from "@/lib/db";
import { getStripe, cancelSubscription } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Permanently delete the signed-in user's account and all their personal data.
// Backs Settings → Account → Delete account, and the self-serve deletion right
// stated in the Privacy Policy. The client signs the user out after a 200 (the
// session JWT still references the now-deleted account until then).
//
// Any live Stripe subscription is cancelled IMMEDIATELY first (pairwise bug #7:
// deletion previously left the subscription billing forever — renewal webhooks
// found no user and were silently acknowledged). Best-effort by design: a
// cancel failure is logged loudly but NEVER blocks the deletion right; an
// orphaned sub is reconcilable from the Stripe dashboard, a blocked deletion
// is a broken legal promise.
//
// Returns an explicit 500 on failure rather than letting the error propagate:
// withLogging re-throws, and a partly-failed deletion must read as an error to
// the client, not a silent success.
export const DELETE = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!rateLimit(`account-delete:${session.user.id}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const stripe = getStripe();
  if (stripe) {
    try {
      const sub = await getSubscription(session.user.id);
      const live =
        sub?.stripe_subscription_id &&
        (sub.payment_status === "acquired" ||
          sub.payment_status === "regular" ||
          sub.payment_status === "failure");
      if (live) {
        await cancelSubscription(stripe, sub.stripe_subscription_id!, true);
        logger.info("stripe.cancel_on_delete", {});
      }
    } catch (err) {
      logger.error("stripe.cancel_on_delete_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    await deleteAccount(session.user.id);
  } catch {
    return NextResponse.json({ error: "Deletion failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
});
