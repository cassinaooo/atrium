import { test, expect } from "@playwright/test";

test.describe("Home screen — no horizontal overflow", () => {
  test("main content container scrollWidth equals clientWidth", async ({ page }) => {
    await page.goto("/");

    // Wait for the page to be hydrated (nav should be visible)
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    const overflows = await page.evaluate(() => {
      const results: { selector: string; scrollWidth: number; clientWidth: number }[] = [];
      const candidates = [document.documentElement, document.body, ...Array.from(document.querySelectorAll("main, [class*='flex-col']"))];
      for (const el of candidates) {
        if (el.scrollWidth > el.clientWidth) {
          results.push({
            selector: el.tagName + (el.className ? "." + (el as HTMLElement).className.split(" ").join(".") : ""),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          });
        }
      }
      return results;
    });

    expect(overflows, `Horizontal overflow found on: ${JSON.stringify(overflows)}`).toHaveLength(0);
  });
});
