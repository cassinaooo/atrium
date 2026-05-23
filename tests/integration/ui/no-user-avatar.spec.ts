import { test, expect } from "@playwright/test";

test.describe("No user avatar in nav", () => {
  test("home screen nav contains no user avatar image", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const nav = page.locator("nav");
    await expect(nav.locator("img")).not.toBeAttached();
  });
});
