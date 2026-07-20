import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ deleteAccount: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/stripe", () => ({ getStripe: vi.fn(), cancelSubscription: vi.fn() }));
vi.mock("@/lib/subscription-db", () => ({ getSubscription: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { deleteAccount } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { getStripe, cancelSubscription } from "@/lib/stripe";
import { getSubscription } from "@/lib/subscription-db";
import { DELETE as rawDELETE } from "@/app/api/account/route";

// withLogging passes (req, ctx); this route ignores ctx.
const CTX = { params: Promise.resolve({}) };
const DELETE = (req: Request) => rawDELETE(req, CTX);

const MOCK_SESSION = { user: { id: "google-uid-abc" } };

function delReq(): Request {
  return new Request("http://localhost:3000/api/account", { method: "DELETE" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(deleteAccount).mockResolvedValue(undefined);
  vi.mocked(rateLimit).mockReturnValue(true);
  vi.mocked(getStripe).mockReturnValue(null as never); // billing off by default
});

describe("DELETE /api/account", () => {
  it("rejects an unauthenticated request with 401 and never touches the DB", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await DELETE(delReq());
    expect(res.status).toBe(401);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes the signed-in user's account by their google id", async () => {
    const res = await DELETE(delReq());
    expect(res.status).toBe(200);
    expect(deleteAccount).toHaveBeenCalledWith("google-uid-abc");
    const json = await res.json();
    expect(json.ok).toBe(true);
  });

  it("is rate limited", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await DELETE(delReq());
    expect(res.status).toBe(429);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("surfaces a 500 (not a swallowed success) if deletion fails", async () => {
    vi.mocked(deleteAccount).mockRejectedValue(new Error("db down"));
    const res = await DELETE(delReq());
    expect(res.status).toBe(500);
  });
});

describe("DELETE /api/account — live subscription is cancelled first (bug #7)", () => {
  const STRIPE = {} as never;

  it("cancels a live subscription IMMEDIATELY before deleting the account", async () => {
    vi.mocked(getStripe).mockReturnValue(STRIPE);
    vi.mocked(getSubscription).mockResolvedValue({
      stripe_subscription_id: "sub_1",
      payment_status: "regular",
    } as never);
    const res = await DELETE(delReq());
    expect(res.status).toBe(200);
    expect(vi.mocked(cancelSubscription).mock.calls[0]).toEqual([STRIPE, "sub_1", true]);
    expect(deleteAccount).toHaveBeenCalledWith("google-uid-abc");
  });

  it("skips Stripe entirely for a user with no live subscription", async () => {
    vi.mocked(getStripe).mockReturnValue(STRIPE);
    vi.mocked(getSubscription).mockResolvedValue({
      stripe_subscription_id: null,
      payment_status: "none",
    } as never);
    const res = await DELETE(delReq());
    expect(res.status).toBe(200);
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("NEVER blocks deletion on a cancel failure (deletion right wins)", async () => {
    vi.mocked(getStripe).mockReturnValue(STRIPE);
    vi.mocked(getSubscription).mockResolvedValue({
      stripe_subscription_id: "sub_1",
      payment_status: "failure",
    } as never);
    vi.mocked(cancelSubscription).mockRejectedValue(new Error("stripe down"));
    const res = await DELETE(delReq());
    expect(res.status).toBe(200);
    expect(deleteAccount).toHaveBeenCalledWith("google-uid-abc");
  });
});
