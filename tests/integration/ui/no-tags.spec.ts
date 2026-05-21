import { test, expect } from "@playwright/test";

test.describe("No type tag badges on home screen", () => {
  test("home screen shows no Article, PDF, or EPUB badges", async ({ page }) => {
    await page.goto("/");

    // Wait for the page to load — either items or empty state
    await page.waitForLoadState("networkidle");

    const tagTexts = ["Article", "PDF", "EPUB"];
    for (const text of tagTexts) {
      await expect(
        page.getByText(text, { exact: true }),
        `Expected no "${text}" badge to be visible`
      ).not.toBeVisible();
    }
  });
});
