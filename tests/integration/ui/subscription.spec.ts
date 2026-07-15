import { test, expect, supaPatch } from "./_fixtures";

// Deterministic subscription UX — drives the REAL DB (patch the worker user's
// payment_status) through the derive → /api/subscription → Settings UI, no Stripe.
// Each test RESTORES payment_status so it can't leave this worker on `free` and
// break the audio specs (default worker state is 'none' → tier demo → audio on).

test.afterEach(async ({ uid }) => {
  await supaPatch("users", `id=eq.${uid}`, { payment_status: "none", first_engagement_at: null });
});

test.describe("Settings → Subscription", () => {
  test("a lapsed (unsubscribed) user sees Free status + a Subscribe button", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "unsubscribed" });
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-subscription");
    await expect(section).toBeVisible({ timeout: 20_000 });
    await expect(section.getByTestId("subscription-status")).toHaveText(/Free/);
    await expect(section.getByTestId("subscription-subscribe")).toBeVisible();
    await expect(section.getByTestId("subscription-unsubscribe")).toHaveCount(0);
  });

  test("a grandfathered gift user shows Complimentary and no Subscribe/Unsubscribe", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "gift" });
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-subscription");
    await expect(section.getByTestId("subscription-status")).toHaveText(/Complimentary/);
    await expect(section.getByTestId("subscription-subscribe")).toHaveCount(0);
    await expect(section.getByTestId("subscription-unsubscribe")).toHaveCount(0);
  });

  test("the trial-ended paywall appears at session start for a free user", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "unsubscribed" });
    await page.goto("/app/settings");
    // SubscriptionProvider shows the trial-ended popup once per session for a free user.
    await expect(page.getByTestId("paywall-trial")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("paywall-title")).toHaveText("Your trial has ended");
    await page.getByTestId("paywall-dismiss").click();
    await expect(page.getByTestId("paywall-trial")).toHaveCount(0);
  });
});
