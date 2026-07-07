import { test, expect } from "@playwright/test";

test.describe("ItemCard", () => {
  test("drag handle icon is not present in the DOM", async ({ page }) => {
    await page.goto("/app");

    // Guard against a vacuous pass: confirm the home screen actually rendered first
    // (on a blank or errored page the handle would also be "absent", so the count
    // assertion alone can't fail).
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    // The drag handle was a div with title="Drag to reorder" containing the ⠿ braille character.
    await expect(page.locator('[title="Drag to reorder"]')).toHaveCount(0);
  });
});
