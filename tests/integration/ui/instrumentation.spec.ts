import { test, expect } from "@playwright/test";

// Client-instrumentation UI surface. Telemetry vendors (Sentry/Vercel) are gated
// on env/keys and no-op locally, so we verify the parts that ARE observable
// without a live vendor: that instrumentation-client doesn't break app boot, and
// that the error boundary renders its recoverable fallback when a route throws.

test.describe("client instrumentation", () => {
  test("app boots with instrumentation-client active (no page error)", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.goto("/");
    // The home screen (authenticated via DISABLE_AUTH) renders its add bar.
    await expect(page.getByTestId("player-audio")).toBeAttached();
    expect(pageErrors, "instrumentation-client must not throw on boot").toEqual([]);
  });

  test("error boundary catches a render crash and offers recovery", async ({ page }) => {
    await page.goto("/dev/crash");
    await expect(page.getByText("Something went wrong")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
