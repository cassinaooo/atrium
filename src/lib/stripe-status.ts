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
  // Period state (stored since migration 20260720000000): optional so older
  // tests/payloads still reduce — absent reads as "renewing, period unknown".
  cancel_at_period_end?: boolean | null;
  current_period_end?: number | null; // unix seconds; item-level in newer APIs
  items?: { data?: Array<{ current_period_end?: number | null }> };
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
  /** Scheduled cancellation flag — false again if the sub is gone (deleted). */
  cancel_at_period_end: boolean;
  /** End of the current billing period (renewal date, or access-until once a
   *  cancellation is scheduled). Null when the sub is gone or unknown. */
  period_ends_at: string | null;
}

// Live period info for the Settings status line, read from a retrieved Stripe
// subscription (not stored — the DB keeps only payment_status/trial_ends_at).
// Pure + structural so it's unit-testable and tolerant of the field moving:
// `current_period_end` is top-level on API 2025-02-24 but lives on the items in
// newer versions — read whichever is present.
export interface SubscriptionPeriodInfo {
  /** True once a cancel-at-period-end has been scheduled (Unsubscribe done). */
  cancelAtPeriodEnd: boolean;
  /** ISO end of the current billing period: the renewal date — or, once a
   *  cancellation is scheduled, the access-until date. Null when unknown. */
  periodEndsAt: string | null;
}

export function subscriptionPeriodInfo(sub: {
  cancel_at_period_end?: boolean | null;
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> };
}): SubscriptionPeriodInfo {
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  return {
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
    periodEndsAt: end ? new Date(end * 1000).toISOString() : null,
  };
}

/** Reduce a subscription.* webhook event to the DB patch it implies. A delete
 *  event forces `unsubscribed` (the subscription is gone); otherwise the patch
 *  follows the subscription's status + trial_end. */
export function reduceSubscriptionEvent(input: SubscriptionEventInput): SubscriptionDbPatch {
  const sub = input.subscription;
  const deleted = input.type === "customer.subscription.deleted";
  const payment_status = deleted ? "unsubscribed" : mapStripeSubscriptionStatus(sub.status);
  // A deleted subscription has no period left — clear the state rather than
  // freezing the last webhook's values.
  const period = deleted
    ? { cancelAtPeriodEnd: false, periodEndsAt: null }
    : subscriptionPeriodInfo(sub);
  return {
    payment_status,
    trial_ends_at: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
    stripe_subscription_id: sub.id,
    stripe_customer_id: sub.customer,
    cancel_at_period_end: period.cancelAtPeriodEnd,
    period_ends_at: period.periodEndsAt,
  };
}
