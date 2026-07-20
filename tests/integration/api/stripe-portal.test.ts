import { describe, it, expect, vi, beforeEach } from "vitest";

// Billing-portal route (the Settings "Update card" action): asserts what the
// route BUILDS into createPortalSession (customer + return_url), plus the
// no-customer and unauthenticated guards.

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
  createPortalSession: vi.fn(),
}));
vi.mock("@/lib/subscription-db", () => ({ getSubscription: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { auth } from "@/auth";
import { getStripe, createPortalSession } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { POST } from "@/app/api/stripe/portal/route";

const STRIPE = {} as never;
const CTX = { params: Promise.resolve({}) };

function portalReq(): Request {
  return new Request("http://localhost:3000/api/stripe/portal", {
    method: "POST",
    headers: { origin: "http://localhost:3000" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "g1" } } as never);
  vi.mocked(getStripe).mockReturnValue(STRIPE);
  vi.mocked(createPortalSession).mockResolvedValue("https://billing.stripe.com/p/session/x");
});

describe("POST /api/stripe/portal", () => {
  it("401s when signed out", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await POST(portalReq(), CTX);
    expect(res.status).toBe(401);
  });

  it("400s for a user with no billing account", async () => {
    vi.mocked(getSubscription).mockResolvedValue({ stripe_customer_id: null } as never);
    const res = await POST(portalReq(), CTX);
    expect(res.status).toBe(400);
    expect(createPortalSession).not.toHaveBeenCalled();
  });

  it("builds a portal session for the row's customer, returning to settings", async () => {
    vi.mocked(getSubscription).mockResolvedValue({ stripe_customer_id: "cus_1" } as never);
    const res = await POST(portalReq(), CTX);
    expect(res.status).toBe(200);
    expect(vi.mocked(createPortalSession).mock.calls[0][1]).toEqual({
      customerId: "cus_1",
      returnUrl: "http://localhost:3000/app/settings",
    });
    expect(await res.json()).toEqual({ url: "https://billing.stripe.com/p/session/x" });
  });

  it("502s (with error body) when Stripe rejects the session", async () => {
    vi.mocked(getSubscription).mockResolvedValue({ stripe_customer_id: "cus_1" } as never);
    vi.mocked(createPortalSession).mockRejectedValue(new Error("no config"));
    const res = await POST(portalReq(), CTX);
    expect(res.status).toBe(502);
  });
});
