import { describe, it, expect, vi, beforeEach } from "vitest";

// The webhook verifies the Stripe signature then drives payment_status through the
// REAL pure reducer (stripe-status) into a mocked DB + analytics. So this asserts
// the whole chain: event → payment_status → DB patch → transition event.

vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
  constructWebhookEvent: vi.fn(),
}));
vi.mock("@/lib/subscription-db", () => ({ applySubscriptionPatch: vi.fn() }));
vi.mock("@/lib/telemetry-server", () => ({ captureServer: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { getStripe, constructWebhookEvent } from "@/lib/stripe";
import { applySubscriptionPatch } from "@/lib/subscription-db";
import { captureServer } from "@/lib/telemetry-server";
import { POST } from "@/app/api/stripe/webhook/route";

const STRIPE = {} as never; // opaque; the route only passes it to constructWebhookEvent

function webhookReq(body = "{}", headers: Record<string, string> = { "stripe-signature": "sig" }): Request {
  return new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", body, headers });
}

const EVENT_CREATED = 1_700_000_000; // unix seconds; the ordering key

function subEvent(type: string, over: Record<string, unknown> = {}) {
  return {
    type,
    created: EVENT_CREATED,
    data: { object: { id: "sub_1", customer: "cus_1", status: "trialing", trial_end: null, ...over } },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getStripe).mockReturnValue(STRIPE);
});

describe("POST /api/stripe/webhook", () => {
  it("acknowledges (no retry) when billing is off", async () => {
    vi.mocked(getStripe).mockReturnValue(null);
    const res = await POST(webhookReq());
    expect(res.status).toBe(200);
  });

  it("400s a missing signature", async () => {
    const res = await POST(webhookReq("{}", {}));
    expect(res.status).toBe(400);
  });

  it("400s an invalid signature (never processes it)", async () => {
    vi.mocked(constructWebhookEvent).mockImplementation(() => {
      throw new Error("bad sig");
    });
    const res = await POST(webhookReq());
    expect(res.status).toBe(400);
    expect(applySubscriptionPatch).not.toHaveBeenCalled();
  });

  it("applies a trialing subscription and fires payment.acquired on the transition", async () => {
    vi.mocked(constructWebhookEvent).mockReturnValue(subEvent("customer.subscription.updated") as never);
    vi.mocked(applySubscriptionPatch).mockResolvedValue({
      googleId: "gid-1",
      previous: "none",
      next: "acquired",
      applied: true,
    });
    const res = await POST(webhookReq());
    expect(res.status).toBe(200);
    // The patch derived from the REAL reducer carries payment_status=acquired,
    // and the event's `created` time is forwarded as the ordering key.
    expect(applySubscriptionPatch).toHaveBeenCalledWith(
      expect.objectContaining({ payment_status: "acquired", stripe_customer_id: "cus_1" }),
      EVENT_CREATED
    );
    expect(captureServer).toHaveBeenCalledWith("gid-1", "payment.acquired", { from: "none" });
  });

  it("fires payment.unsubscribed on subscription.deleted", async () => {
    vi.mocked(constructWebhookEvent).mockReturnValue(
      subEvent("customer.subscription.deleted", { status: "canceled" }) as never
    );
    vi.mocked(applySubscriptionPatch).mockResolvedValue({
      googleId: "gid-1",
      previous: "regular",
      next: "unsubscribed",
      applied: true,
    });
    await POST(webhookReq());
    expect(captureServer).toHaveBeenCalledWith("gid-1", "payment.unsubscribed", { from: "regular" });
  });

  it("does NOT fire an event when the status did not change", async () => {
    vi.mocked(constructWebhookEvent).mockReturnValue(subEvent("customer.subscription.updated") as never);
    vi.mocked(applySubscriptionPatch).mockResolvedValue({
      googleId: "gid-1",
      previous: "acquired",
      next: "acquired",
      applied: true,
    });
    await POST(webhookReq());
    expect(captureServer).not.toHaveBeenCalled();
  });

  it("200s and fires NO analytics for a stale/out-of-order event (applied=false)", async () => {
    // The DB guard rejected the patch because the event predates the last one
    // applied — a redelivered `deleted` must not clobber newer state or emit a
    // spurious transition event.
    vi.mocked(constructWebhookEvent).mockReturnValue(
      subEvent("customer.subscription.deleted", { status: "canceled" }) as never
    );
    vi.mocked(applySubscriptionPatch).mockResolvedValue({
      googleId: "gid-1",
      previous: "regular",
      next: "unsubscribed",
      applied: false,
    });
    const res = await POST(webhookReq());
    expect(res.status).toBe(200);
    expect(captureServer).not.toHaveBeenCalled();
  });

  it("200s a cross-delivered event for an unknown customer (no user matched)", async () => {
    vi.mocked(constructWebhookEvent).mockReturnValue(subEvent("customer.subscription.updated") as never);
    vi.mocked(applySubscriptionPatch).mockResolvedValue(null);
    const res = await POST(webhookReq());
    expect(res.status).toBe(200);
    expect(captureServer).not.toHaveBeenCalled();
  });

  it("500s (so Stripe retries) when processing throws", async () => {
    vi.mocked(constructWebhookEvent).mockReturnValue(subEvent("customer.subscription.updated") as never);
    vi.mocked(applySubscriptionPatch).mockRejectedValue(new Error("db down"));
    const res = await POST(webhookReq());
    expect(res.status).toBe(500);
  });
});
