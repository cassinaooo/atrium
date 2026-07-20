import { describe, it, expect } from "vitest";
import { mapStripeSubscriptionStatus, reduceSubscriptionEvent, subscriptionPeriodInfo } from "@/lib/stripe-status";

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
      cancel_at_period_end: false,
      period_ends_at: null,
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

describe("subscriptionPeriodInfo", () => {
  it("reads top-level current_period_end (API 2025-02-24 shape)", () => {
    const out = subscriptionPeriodInfo({ cancel_at_period_end: false, current_period_end: 1787196785 });
    expect(out.cancelAtPeriodEnd).toBe(false);
    expect(out.periodEndsAt).toBe(new Date(1787196785 * 1000).toISOString());
  });

  it("falls back to the item-level current_period_end (newer API shape)", () => {
    const out = subscriptionPeriodInfo({
      cancel_at_period_end: true,
      items: { data: [{ current_period_end: 1787196785 }] },
    });
    expect(out.cancelAtPeriodEnd).toBe(true);
    expect(out.periodEndsAt).toBe(new Date(1787196785 * 1000).toISOString());
  });

  it("degrades to nulls when neither is present", () => {
    const out = subscriptionPeriodInfo({});
    expect(out).toEqual({ cancelAtPeriodEnd: false, periodEndsAt: null });
  });
});

describe("reduceSubscriptionEvent period state", () => {
  it("carries cancel_at_period_end + period end into the patch", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.updated",
      subscription: {
        id: "sub_1", customer: "cus_1", status: "active", trial_end: null,
        cancel_at_period_end: true, current_period_end: 1787196785,
      },
    });
    expect(out.cancel_at_period_end).toBe(true);
    expect(out.period_ends_at).toBe(new Date(1787196785 * 1000).toISOString());
  });

  it("clears period state on subscription.deleted (no period left)", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.deleted",
      subscription: {
        id: "sub_1", customer: "cus_1", status: "canceled", trial_end: null,
        cancel_at_period_end: true, current_period_end: 1787196785,
      },
    });
    expect(out.cancel_at_period_end).toBe(false);
    expect(out.period_ends_at).toBeNull();
  });

  it("defaults to renewing/unknown when the payload omits the fields", () => {
    const out = reduceSubscriptionEvent({
      type: "customer.subscription.updated",
      subscription: { id: "sub_1", customer: "cus_1", status: "active", trial_end: null },
    });
    expect(out.cancel_at_period_end).toBe(false);
    expect(out.period_ends_at).toBeNull();
  });
});
