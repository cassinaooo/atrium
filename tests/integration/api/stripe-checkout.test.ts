import { describe, it, expect, vi, beforeEach } from "vitest";

// Checkout route: the trial-eligibility decision (one trial per user — pairwise
// bug #5) drives what the route BUILDS into createCheckoutSession. Mocked auth/
// stripe/db; asserts the built call args, not the mock echo.

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
  getPriceId: vi.fn(),
  ensureCustomer: vi.fn(),
  createCheckoutSession: vi.fn(),
}));
vi.mock("@/lib/subscription-db", () => ({
  getSubscription: vi.fn(),
  setStripeCustomerId: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ getUserProfile: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { auth } from "@/auth";
import { getStripe, getPriceId, ensureCustomer, createCheckoutSession } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { getUserProfile } from "@/lib/db";
import { POST } from "@/app/api/stripe/checkout/route";

const STRIPE = {} as never;
const CTX = { params: Promise.resolve({}) };

function checkoutReq(): Request {
  return new Request("http://localhost:3000/api/stripe/checkout", {
    method: "POST",
    headers: { origin: "http://localhost:3000" },
  });
}

function subRow(over: Record<string, unknown> = {}) {
  return {
    google_id: "g1",
    payment_status: "none",
    first_engagement_at: null,
    trial_ends_at: null,
    trial_duration_days: 14,
    demo_duration_days: null,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: null,
    cancel_at_period_end: false,
    period_ends_at: null,
    ...over,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "g1" } } as never);
  vi.mocked(getStripe).mockReturnValue(STRIPE);
  vi.mocked(getPriceId).mockResolvedValue("price_1");
  vi.mocked(ensureCustomer).mockResolvedValue("cus_1");
  vi.mocked(getUserProfile).mockResolvedValue({ email: "u@test.com" } as never);
  vi.mocked(createCheckoutSession).mockResolvedValue("https://checkout.stripe.com/x");
});

describe("POST /api/stripe/checkout — trial eligibility (one trial per user)", () => {
  it("grants the user's trial days to a never-subscribed user (payment_status none)", async () => {
    vi.mocked(getSubscription).mockResolvedValue(subRow({ payment_status: "none" }));
    const res = await POST(checkoutReq(), CTX);
    expect(res.status).toBe(200);
    expect(vi.mocked(createCheckoutSession).mock.calls[0][1]).toMatchObject({ trialDays: 14 });
  });

  it("keeps a promo trial=0 intact for a new user (immediate charge)", async () => {
    vi.mocked(getSubscription).mockResolvedValue(
      subRow({ payment_status: "none", trial_duration_days: 0 })
    );
    await POST(checkoutReq(), CTX);
    expect(vi.mocked(createCheckoutSession).mock.calls[0][1]).toMatchObject({ trialDays: 0 });
  });

  it("gives NO trial to a returning unsubscribed user (no trial→cancel→retrial loop)", async () => {
    vi.mocked(getSubscription).mockResolvedValue(
      subRow({ payment_status: "unsubscribed", trial_ends_at: "2026-07-20T00:00:00.000Z" })
    );
    const res = await POST(checkoutReq(), CTX);
    expect(res.status).toBe(200);
    expect(vi.mocked(createCheckoutSession).mock.calls[0][1]).toMatchObject({ trialDays: 0 });
  });
});
