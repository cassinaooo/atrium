// Checkout trial wiring: trial_period_days comes from users.trial_duration_days
// (promo-overridable). trial = 0 means NO trial — Stripe rejects
// `trial_period_days: 0` outright, so the field must be OMITTED, which makes
// the card-add charge immediately (demo → payment required, no free window).
import { describe, it, expect, vi } from "vitest";
import { createCheckoutSession } from "@/lib/stripe";
import type Stripe from "stripe";

function stripeMock() {
  const create = vi.fn().mockResolvedValue({ url: "https://checkout.stripe.test/s" });
  return { stripe: { checkout: { sessions: { create } } } as unknown as Stripe, create };
}

const base = {
  customerId: "cus_1",
  priceId: "price_1",
  googleId: "g-1",
  successUrl: "https://x/app/settings?subscription=success",
  cancelUrl: "https://x/app/settings?subscription=cancelled",
};

describe("createCheckoutSession trial handling", () => {
  it("passes a positive trial through as trial_period_days", async () => {
    const { stripe, create } = stripeMock();
    await createCheckoutSession(stripe, { ...base, trialDays: 30 });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ subscription_data: { trial_period_days: 30 } })
    );
  });

  it("OMITS subscription_data entirely when trial is 0 (immediate charge)", async () => {
    const { stripe, create } = stripeMock();
    await createCheckoutSession(stripe, { ...base, trialDays: 0 });
    const args = create.mock.calls[0][0];
    expect(args.subscription_data).toBeUndefined();
    // Everything else is unchanged.
    expect(args).toMatchObject({ mode: "subscription", customer: "cus_1" });
  });
});
