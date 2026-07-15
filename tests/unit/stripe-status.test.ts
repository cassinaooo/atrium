import { describe, it, expect } from "vitest";
import { mapStripeSubscriptionStatus, reduceSubscriptionEvent } from "@/lib/stripe-status";

// Pure mapping from Stripe's subscription lifecycle to our payment_status machine
// (ruling F in docs/customer-journey.md). Keeps the webhook handler a thin shell
// around a testable pure core.

describe("mapStripeSubscriptionStatus", () => {
  it("maps the known Stripe statuses to payment_status", () => {
    expect(mapStripeSubscriptionStatus("trialing")).toBe("acquired");
    expect(mapStripeSubscriptionStatus("active")).toBe("regular");
    expect(mapStripeSubscriptionStatus("past_due")).toBe("failure");
    expect(mapStripeSubscriptionStatus("unpaid")).toBe("failure");
    expect(mapStripeSubscriptionStatus("canceled")).toBe("unsubscribed");
  });

  it("maps incomplete states to 'none' (no active subscription yet)", () => {
    expect(mapStripeSubscriptionStatus("incomplete")).toBe("none");
    expect(mapStripeSubscriptionStatus("incomplete_expired")).toBe("none");
  });

  it("falls back to 'none' for an unknown status (never silently grants access)", () => {
    expect(mapStripeSubscriptionStatus("paused")).toBe("none");
    expect(mapStripeSubscriptionStatus("something_new")).toBe("none");
  });
});

describe("reduceSubscriptionEvent — subscription.* → DB update", () => {
  it("derives payment_status + trial_ends_at + ids from a trialing subscription", () => {
    const trialEnd = 1_800_000_000; // unix seconds
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.updated",
      subscription: {
        id: "sub_1",
        customer: "cus_1",
        status: "trialing",
        trial_end: trialEnd,
      },
    });
    expect(out).toEqual({
      payment_status: "acquired",
      trial_ends_at: new Date(trialEnd * 1000).toISOString(),
      stripe_subscription_id: "sub_1",
      stripe_customer_id: "cus_1",
    });
  });

  it("maps an active subscription to regular and clears the trial", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.updated",
      subscription: { id: "sub_1", customer: "cus_1", status: "active", trial_end: null },
    });
    expect(out.payment_status).toBe("regular");
    expect(out.trial_ends_at).toBeNull();
  });

  it("forces unsubscribed on subscription.deleted regardless of the status field", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.deleted",
      subscription: { id: "sub_1", customer: "cus_1", status: "canceled", trial_end: null },
    });
    expect(out.payment_status).toBe("unsubscribed");
  });

  it("maps a past_due subscription to failure", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.updated",
      subscription: { id: "sub_1", customer: "cus_1", status: "past_due", trial_end: null },
    });
    expect(out.payment_status).toBe("failure");
  });
});
