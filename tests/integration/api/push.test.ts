import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/push-db", () => ({
  savePushSubscription: vi.fn(),
  getPushSubscriptionsByUserId: vi.fn(),
  deletePushSubscriptionByEndpoint: vi.fn(),
  deleteOwnPushSubscription: vi.fn(),
}));
vi.mock("web-push", () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: vi.fn() },
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { logger } from "@/lib/logger";
import webpush from "web-push";
import {
  savePushSubscription,
  getPushSubscriptionsByUserId,
  deletePushSubscriptionByEndpoint,
  deleteOwnPushSubscription,
} from "@/lib/push-db";
import { sendShareNotificationToUser } from "@/lib/push";
import { POST as subscribePOST, DELETE as subscribeDELETE } from "@/app/api/push/subscribe/route";
import { GET as vapidGET } from "@/app/api/push/vapid/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "alice@example.com" } };
const NO_CTX = { params: Promise.resolve({}) };

const SUB_A = { endpoint: "https://push.example/a", p256dh: "key-a", auth: "auth-a" };
const SUB_B = { endpoint: "https://push.example/b", p256dh: "key-b", auth: "auth-b" };

const CLIENT_SUB = {
  endpoint: "https://push.example/a",
  expirationTime: null,
  keys: { p256dh: "key-a", auth: "auth-a" },
};

function jsonReq(body: unknown, method = "POST"): Request {
  return new Request("http://localhost:3000/api/push/subscribe", {
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  process.env.VAPID_PUBLIC_KEY = "BE9HhsYS3tAHtbcr72fyO8CM6zES-J-ssPRTj-Uqm2DrqrNEEsSwub5Hh257sriMGj6gnOr5mkx-p0hQX7ZArJc";
  process.env.VAPID_PRIVATE_KEY = "UAn00UmC5Lwmcvt5bwHQQDQQTePcfa6dGERw1c3Bdmc";
  process.env.VAPID_SUBJECT = "mailto:test@test.com";
});

describe("sendShareNotificationToUser", () => {
  it("pushes the exact notification text to every subscription the recipient has", async () => {
    vi.mocked(getPushSubscriptionsByUserId).mockResolvedValueOnce([SUB_A, SUB_B] as never);
    vi.mocked(webpush.sendNotification).mockResolvedValue({} as never);

    await sendShareNotificationToUser("recipient-uuid", "Ana shared a link with you: The Bitter Lesson");

    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    const payload = JSON.stringify({
      title: "Ana shared a link with you: The Bitter Lesson",
      url: "/inbox",
    });
    expect(webpush.sendNotification).toHaveBeenNthCalledWith(
      1,
      { endpoint: SUB_A.endpoint, keys: { p256dh: SUB_A.p256dh, auth: SUB_A.auth } },
      payload
    );
    expect(webpush.sendNotification).toHaveBeenNthCalledWith(
      2,
      { endpoint: SUB_B.endpoint, keys: { p256dh: SUB_B.p256dh, auth: SUB_B.auth } },
      payload
    );
  });

  it("no-ops (no throw, no send) when the recipient has no subscriptions", async () => {
    vi.mocked(getPushSubscriptionsByUserId).mockResolvedValueOnce([]);
    // null (not a summary) signals "no push attempted" so the caller skips push.sent.
    await expect(sendShareNotificationToUser("recipient-uuid", "hi")).resolves.toBeNull();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
    // The "shares delivered but no notification" case is now LOGGED, not silent —
    // this is the signal that would have surfaced the prod incident.
    expect(logger.info).toHaveBeenCalledWith("push.skip", {
      reason: "no_subscription",
      recipientUserId: "recipient-uuid",
    });
  });

  it("logs a delivery summary (attempted/delivered/pruned/failed)", async () => {
    vi.mocked(getPushSubscriptionsByUserId).mockResolvedValueOnce([SUB_A, SUB_B] as never);
    vi.mocked(webpush.sendNotification)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce({ statusCode: 500, message: "boom" } as never);

    await sendShareNotificationToUser("recipient-uuid", "hi");

    expect(logger.info).toHaveBeenCalledWith("push.send_done", {
      recipientUserId: "recipient-uuid",
      attempted: 2,
      delivered: 1,
      pruned: 0,
      failed: 1,
    });
    // A genuine (non-404/410) failure is surfaced as an error log, not swallowed.
    expect(logger.error).toHaveBeenCalledWith(
      "push.send_failed",
      expect.objectContaining({ status: 500 })
    );
  });

  it("no-ops when VAPID keys are not configured", async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    await sendShareNotificationToUser("recipient-uuid", "hi");
    expect(getPushSubscriptionsByUserId).not.toHaveBeenCalled();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it("prunes a stale subscription on a 410 Gone and still delivers to the others", async () => {
    vi.mocked(getPushSubscriptionsByUserId).mockResolvedValueOnce([SUB_A, SUB_B] as never);
    vi.mocked(webpush.sendNotification)
      .mockRejectedValueOnce({ statusCode: 410 } as never)
      .mockResolvedValueOnce({} as never);

    // Returns the delivery summary so product analytics can record real counts.
    await expect(
      sendShareNotificationToUser("recipient-uuid", "hi")
    ).resolves.toEqual({ attempted: 2, delivered: 1, pruned: 1, failed: 0 });

    expect(deletePushSubscriptionByEndpoint).toHaveBeenCalledWith(SUB_A.endpoint);
    expect(deletePushSubscriptionByEndpoint).not.toHaveBeenCalledWith(SUB_B.endpoint);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/push/subscribe", () => {
  it("stores the subscription for the session user", async () => {
    const res = await subscribePOST(jsonReq(CLIENT_SUB), NO_CTX);
    expect(res.status).toBe(200);
    expect(savePushSubscription).toHaveBeenCalledWith("google-uid-abc", {
      endpoint: CLIENT_SUB.endpoint,
      keys: { p256dh: "key-a", auth: "auth-a" },
    });
  });

  it("400 on a malformed subscription (missing keys)", async () => {
    const res = await subscribePOST(jsonReq({ endpoint: "https://push.example/x" }), NO_CTX);
    expect(res.status).toBe(400);
    expect(savePushSubscription).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await subscribePOST(jsonReq(CLIENT_SUB), NO_CTX);
    expect(res.status).toBe(401);
  });
});

describe("DELETE /api/push/subscribe", () => {
  it("removes the subscription scoped to the session user (regression: was unscoped by endpoint)", async () => {
    const res = await subscribeDELETE(jsonReq({ endpoint: CLIENT_SUB.endpoint }, "DELETE"), NO_CTX);
    expect(res.status).toBe(200);
    // Must go through the OWNER-scoped delete (googleId + endpoint), never the
    // unscoped by-endpoint delete — otherwise any user could delete another
    // user's subscription by its endpoint.
    expect(deleteOwnPushSubscription).toHaveBeenCalledWith("google-uid-abc", CLIENT_SUB.endpoint);
    expect(deletePushSubscriptionByEndpoint).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await subscribeDELETE(jsonReq({ endpoint: "x" }, "DELETE"), NO_CTX);
    expect(res.status).toBe(401);
  });
});

describe("GET /api/push/vapid", () => {
  it("exposes the public VAPID key for the client to subscribe with", async () => {
    const res = await vapidGET(new Request("http://localhost:3000/api/push/vapid"), NO_CTX);
    expect(res.status).toBe(200);
    expect((await res.json()).publicKey).toBe(process.env.VAPID_PUBLIC_KEY);
  });

  // The exact prod failure: the env var was wired to a literal placeholder. Serve
  // null (so the client cleanly no-ops) AND log it loudly so the deploy misconfig
  // is obvious in Vercel logs — instead of shipping a key that throws downstream.
  it("serves null and logs when the configured key is a placeholder/malformed", async () => {
    process.env.VAPID_PUBLIC_KEY = "<PUBLIC_KEY>";
    const res = await vapidGET(new Request("http://localhost:3000/api/push/vapid"), NO_CTX);
    expect(res.status).toBe(200);
    expect((await res.json()).publicKey).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      "push.vapid_key_invalid",
      expect.objectContaining({ length: "<PUBLIC_KEY>".length })
    );
  });

  it("serves null (no error log) when no key is configured at all", async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    const res = await vapidGET(new Request("http://localhost:3000/api/push/vapid"), NO_CTX);
    expect((await res.json()).publicKey).toBeNull();
    expect(logger.error).not.toHaveBeenCalledWith("push.vapid_key_invalid", expect.anything());
  });
});
