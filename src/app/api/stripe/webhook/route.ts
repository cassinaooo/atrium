import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe, constructWebhookEvent } from "@/lib/stripe";
import { reduceSubscriptionEvent } from "@/lib/stripe-status";
import { applySubscriptionPatch } from "@/lib/subscription-db";
import type { PaymentStatus } from "@/lib/subscription";
import { captureServer, type ServerAnalyticsEvent } from "@/lib/telemetry-server";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
// PUBLIC route (Stripe isn't logged in) — authenticated by the webhook SIGNATURE,
// not a session. NOT wrapped in withLogging: signature verification needs the RAW
// request body, and we log explicitly here instead.

// Subscription lifecycle events we act on. Everything else 200s as a no-op (Stripe
// retries only non-2xx, so acknowledging keeps the event log clean).
const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

// payment_status → the analytics transition event (only the statuses a webhook can
// produce; 'none'/'gift' don't emit).
const TRANSITION_EVENT: Partial<Record<PaymentStatus, ServerAnalyticsEvent>> = {
  acquired: "payment.acquired",
  regular: "payment.regular",
  failure: "payment.failure",
  unsubscribed: "payment.unsubscribed",
};

export async function POST(req: Request): Promise<Response> {
  const stripe = getStripe();
  if (!stripe) {
    // Billing not configured (no key) — acknowledge so Stripe doesn't retry.
    return NextResponse.json({ received: true, billing: "off" });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature" }, { status: 400 });

  const payload = await req.text();
  let event: Stripe.Event;
  try {
    event = constructWebhookEvent(stripe, payload, signature);
  } catch (err) {
    logger.warn("stripe.webhook_bad_signature", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    if (SUBSCRIPTION_EVENTS.has(event.type)) {
      const patch = reduceSubscriptionEvent({
        type: event.type,
        subscription: event.data.object as unknown as {
          id: string;
          customer: string;
          status: string;
          trial_end: number | null;
        },
      });
      const result = await applySubscriptionPatch(patch, event.created);
      if (!result) {
        // No user has this customer id — a foreign / cross-delivered sandbox event.
        logger.info("stripe.webhook_no_user", { type: event.type, customer: patch.stripe_customer_id });
      } else if (!result.applied) {
        // Out-of-order / redelivered event older than the last one we applied —
        // ignore so it can't overwrite newer subscription state. Ack (200) so
        // Stripe stops retrying.
        logger.info("stripe.webhook_stale", { type: event.type, customer: patch.stripe_customer_id });
      } else {
        logger.info("stripe.webhook_applied", {
          type: event.type,
          from: result.previous,
          to: result.next,
        });
        // Fire the payment-transition analytics event only on a real change.
        const transition = result.previous !== result.next ? TRANSITION_EVENT[result.next] : undefined;
        if (transition) {
          await captureServer(result.googleId, transition, { from: result.previous });
        }
      }
    } else {
      logger.info("stripe.webhook_ignored", { type: event.type });
    }
  } catch (err) {
    // A processing failure must return non-2xx so Stripe RETRIES (the event isn't lost).
    logger.error("stripe.webhook_process_failed", {
      type: event.type,
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
