import { test, expect } from "@playwright/test";

// Client-instrumentation UI surface. The telemetry vendors (Sentry/Vercel) are
// gated on env/keys and no-op locally, so beacons aren't observable here. What IS
// observable end-to-end without a live vendor — and without a seeded DB — is the
// error boundary: hitting /dev/crash (a diagnostic route that throws on render,
// and 404s in prod) renders the recoverable fallback from src/app/error.tsx.
//
// This one navigation also proves the instrumentation chrome boots cleanly: the
// page only reaches the boundary after the root layout mounts PlayerProvider +
// <Analytics/>/<SpeedInsights/>/WebVitalsReporter and instrumentation-client runs
// — if any of those threw, there'd be no fallback to assert on.
test.describe("client instrumentation", () => {
  test("error boundary catches a render crash and offers recovery", async ({ page }) => {
    await page.goto("/app/dev/crash");
    await expect(page.getByText("Something went wrong")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
