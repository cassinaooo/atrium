import { test, expect } from "@playwright/test";

test.describe("No horizontal scroll on home screen", () => {
  test("body and main container have no horizontal overflow", async ({ page }) => {
    await page.goto("/");

    // Wait for the page to be interactive (nav renders)
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    const overflow = await page.evaluate(() => {
      const body = document.body;
      const html = document.documentElement;

      return {
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        htmlScrollWidth: html.scrollWidth,
        htmlClientWidth: html.clientWidth,
        viewportWidth: window.innerWidth,
      };
    });

    expect(
      overflow.bodyScrollWidth,
      `body scrollWidth (${overflow.bodyScrollWidth}) exceeds clientWidth (${overflow.bodyClientWidth})`
    ).toBeLessThanOrEqual(overflow.bodyClientWidth);

    expect(
      overflow.htmlScrollWidth,
      `html scrollWidth (${overflow.htmlScrollWidth}) exceeds clientWidth (${overflow.htmlClientWidth})`
    ).toBeLessThanOrEqual(overflow.htmlClientWidth);
  });

  test("no element causes horizontal overflow", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    // Find any element that overflows the viewport width
    const offenders = await page.evaluate(() => {
      const viewportWidth = document.documentElement.clientWidth;
      const results: { tag: string; id: string; className: string; right: number }[] = [];

      document.querySelectorAll("*").forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.right > viewportWidth + 1) {
          results.push({
            tag: el.tagName,
            id: el.id,
            className: (el as HTMLElement).className?.slice(0, 80) ?? "",
            right: Math.round(rect.right),
          });
        }
      });

      return results;
    });

    expect(
      offenders,
      `Elements extending beyond viewport: ${JSON.stringify(offenders, null, 2)}`
    ).toHaveLength(0);
  });
});
