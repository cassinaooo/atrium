import { test, expect } from "@playwright/test";

test.describe("No unsupported-format badges on home screen", () => {
  // The Atrium redesign DOES tag rows by kind (ARTICLE / PASSAGE) — that's an
  // intentional affordance. What must never appear are badges for formats the app
  // doesn't support (PDF / EPUB were never real types).
  test("home screen shows no PDF or EPUB badges", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");

    for (const text of ["PDF", "EPUB"]) {
      await expect(
        page.getByText(text, { exact: true }),
        `Expected no "${text}" badge to be visible`
      ).not.toBeVisible();
    }
  });
});
