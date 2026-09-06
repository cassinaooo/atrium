import { test, expect } from "@playwright/test";

// Public side-by-side book reader: original diplomatic transcription next to
// the Brazilian Portuguese translation, with a per-page toggle that swaps the
// original column for the page scan. The route is public (no auth()), so this
// spec needs no worker-user fixture — it never touches the DB.
//
// The page renders from the committed manifest (content/books/…), so these
// assertions are structural (counts match, toggle works), not content-exact.

const ROUTE = "/app/books/translations/historyes-of-troye";

// The scan opens with covers/flyleaves (blank pages render scan-only, no
// toggle) — text assertions target the first PRINTED page.
const PRINTED_PAGE = '[data-testid="book-page"]:not([data-blank])';

test.describe("Books reader (public route)", () => {
  test("renders the title and paragraph-aligned side-by-side text", async ({ page }) => {
    await page.goto(ROUTE);

    await expect(page.getByRole("heading", { level: 1 })).toContainText(/historyes of troye/i);

    const pages = page.getByTestId("book-page");
    await expect(pages.first()).toBeVisible();
    expect(await pages.count()).toBeGreaterThan(0);

    // Paragraph alignment: every original paragraph has a translation partner.
    const first = page.locator(PRINTED_PAGE).first();
    const originals = await first.getByTestId("para-original").count();
    const translations = await first.getByTestId("para-translation").count();
    expect(originals).toBeGreaterThan(0);
    expect(originals).toBe(translations);
  });

  test("toggle swaps the original column for the page scan and back", async ({ page }) => {
    await page.goto(ROUTE);

    const first = page.locator(PRINTED_PAGE).first();
    await expect(first.getByTestId("para-original").first()).toBeVisible();
    await expect(first.getByTestId("page-scan")).toHaveCount(0);

    await first.getByTestId("scan-toggle").click();
    const scan = first.getByTestId("page-scan");
    await expect(scan).toBeVisible();
    // Scan src is built from the manifest imageBase + page image name.
    await expect(scan).toHaveAttribute("src", /page-\d{3}\.jpg$/);
    // The transcription is hidden while the scan shows; translation stays.
    await expect(first.getByTestId("para-original").first()).toBeHidden();
    await expect(first.getByTestId("para-translation").first()).toBeVisible();

    await first.getByTestId("scan-toggle").click();
    await expect(first.getByTestId("para-original").first()).toBeVisible();
    await expect(first.getByTestId("page-scan")).toHaveCount(0);
  });

  test("no horizontal overflow on the narrow (folded) viewport", async ({ page }) => {
    await page.setViewportSize({ width: 344, height: 748 });
    await page.goto(ROUTE);
    await expect(page.getByTestId("book-page").first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
