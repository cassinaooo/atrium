// Pure mapping from Stripe's subscription lifecycle onto our payment_status
// machine (ruling F, docs/customer-journey.md). No SDK import — the webhook route
// is a thin shell that verifies the signature then hands the parsed event here, so
// the interesting logic is unit-testable without Stripe.
import type { PaymentStatus } from "./subscription";

/** Map a Stripe `Subscription.status` to our payment_status. Unknown/incomplete
 *  states resolve to 'none' so a surprise status never silently grants access. */
export function mapStripeSubscriptionStatus(status: string): PaymentStatus {
  switch (status) {
    case "trialing":
      return "acquired";
    case "active":
      return "regular";
    case "past_due":
    case "unpaid":
      return "failure";
    case "canceled":
      return "unsubscribed";
    default:
      // incomplete, incomplete_expired, paused, or anything new.
      return "none";
  }
}

// The minimal shape the reducer needs from a Stripe subscription — kept structural
// so a test doesn't need the SDK's giant type and the route can pass the raw object.
export interface StripeSubscriptionLike {
  id: string;
  customer: string;
  status: string;
  trial_end: number | null; // unix seconds
}

export interface SubscriptionEventInput {
  type: string; // e.g. "customer.subscription.updated" | "...deleted"
  subscription: StripeSubscriptionLike;
}

// The DB patch a subscription event implies. All fields are the authoritative
// new values; the caller applies them to the user identified by stripe_customer_id.
export interface SubscriptionDbPatch {
  payment_status: PaymentStatus;
  trial_ends_at: string | null;
  stripe_subscription_id: string;
  stripe_customer_id: string;
}

/** Reduce a subscription.* webhook event to the DB patch it implies. A delete
 *  event forces `unsubscribed` (the subscription is gone); otherwise the patch
 *  follows the subscription's status + trial_end. */
export function reduceSubscriptionEvent(input: SubscriptionEventInput): SubscriptionDbPatch {
  const sub = input.subscription;
  const payment_status =
    input.type === "customer.subscription.deleted"
      ? "unsubscribed"
      : mapStripeSubscriptionStatus(sub.status);
  return {
    payment_status,
    trial_ends_at: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
    stripe_subscription_id: sub.id,
    stripe_customer_id: sub.customer,
  };
}
