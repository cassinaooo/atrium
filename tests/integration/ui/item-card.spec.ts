import { test, expect } from "@playwright/test";

test.describe("ItemCard", () => {
  test("drag handle icon is not present in the DOM", async ({ page }) => {
    await page.goto("/");

    // The drag handle was a div with title="Drag to reorder" containing the ⠿ braille character.
    await expect(page.locator('[title="Drag to reorder"]')).toHaveCount(0);
  });
});
