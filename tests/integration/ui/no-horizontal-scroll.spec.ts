import { test, expect } from "@playwright/test";

// Measure overflow at the REAL primary target — Galaxy Z Fold 6 unfolded portrait
// (884×1104, mobile) — not the project's Desktop Chrome default (1280×720). A
// horizontal-overflow regression only shows at the actual form factor. (No visual
// baseline here, so overriding the viewport is safe — unlike the drag-reorder
// snapshot, which would need its .png regenerated.)
test.use({ viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true });

test.describe("No horizontal scroll on home screen", () => {
  test("body and main container have no horizontal overflow", async ({ page }) => {
    await page.goto("/app");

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
    await page.goto("/app");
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
