import { test, expect, supaGet } from "./_fixtures";

// Web Push notifications for incoming shares. Real end-to-end delivery (an OS
// notification appearing) is device-only and cannot be reproduced in CI — the
// browser push service (FCM/autopush) isn't reachable and Playwright can't drive
// a real OS notification. So we assert the parts that ARE deterministic:
//   • the client registrar wiring: subscribe → POST /api/push/subscribe → DB row.
// The send path + exact notification text are covered by the Vitest suites
// (tests/unit/share-notification.test.ts, tests/integration/api/push.test.ts).
test.describe("Share notifications — push subscription registration", () => {
  test("the app registers a Web Push subscription for the signed-in user", async ({
    page,
    context,
    uid,
  }) => {
    await context.grantPermissions(["notifications"]);

    // Stub the browser's notification + push surfaces:
    //  • Notification.permission: headless Chromium reports "denied" even after
    //    grantPermissions (notifications are gated on a real user), so force it
    //    "granted" — otherwise the registrar correctly bails before subscribing.
    //  • pushManager.subscribe: there's no live push service (FCM/autopush) in CI,
    //    so return a deterministic fake subscription.
    // This is deliberate: real OS delivery is device-only; here we assert only OUR
    // wiring (subscribe → POST /api/push/subscribe → DB row).
    await context.addInitScript(() => {
      try {
        Object.defineProperty(Notification, "permission", {
          configurable: true,
          get: () => "granted",
        });
      } catch {
        /* ignore — already granted */
      }
      Notification.requestPermission = async () => "granted" as NotificationPermission;
      if (typeof PushManager === "undefined") return;
      const endpoint = "https://push.test/" + Math.random().toString(36).slice(2);
      const fake = {
        endpoint,
        expirationTime: null,
        keys: { p256dh: "test-p256dh", auth: "test-auth" },
        toJSON() {
          return { endpoint, expirationTime: null, keys: this.keys };
        },
        unsubscribe: async () => true,
      };
      PushManager.prototype.getSubscription = async function () {
        return null;
      };
      PushManager.prototype.subscribe = async function () {
        return fake as unknown as PushSubscription;
      };
    });

    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/push/subscribe") && r.request().method() === "POST",
      { timeout: 20_000 }
    );
    await page.goto("/app");
    await saved;

    const subs = await supaGet<{ endpoint: string }>(
      "push_subscriptions",
      `user_id=eq.${uid}&select=endpoint`
    );
    expect(subs.length).toBe(1);
    expect(subs[0].endpoint).toMatch(/^https:\/\/push\.test\//);
  });
});
