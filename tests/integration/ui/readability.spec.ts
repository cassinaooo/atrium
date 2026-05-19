import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";

// Same-origin fixture served from /public/__test__. Same-origin = no CORS,
// no external network dependency, deterministic content.
const FIXTURE_PATH = "/__test__/article.html";

// If set, save a screenshot at each labelled step under this dir for manual review.
// Default execution does NOT render to png — enable per-run:
//   SCREENSHOT_DIR=/tmp/readability-snaps npm run test:ui -- readability
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR;

function snap(label: string) {
  if (!SCREENSHOT_DIR) return null;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  return `${SCREENSHOT_DIR}/${label}.png`;
}

test.describe("Readability extraction (same-origin fixture)", () => {
  test("extracts title + body and surfaces 'will be saved' state", async ({ page, baseURL }) => {
    await page.goto("/");
    const homeSnap = snap("01-home");
    if (homeSnap) await page.screenshot({ path: homeSnap });

    const url = `${baseURL}${FIXTURE_PATH}`;
    await page.click('input[type="url"]');
    await page.keyboard.type(url);

    // Use the button name — "Sign out" is also type=submit and would match a generic selector.
    await page.getByRole("button", { name: "Preview" }).click();

    // Modal opens — close-button aria-label is a reliable anchor.
    await expect(page.getByRole("button", { name: "Close preview" })).toBeVisible();
    const modalSnap = snap("02-modal-open");
    if (modalSnap) await page.screenshot({ path: modalSnap });

    // Default tab is Readability — extraction completes → footer changes.
    await expect(page.getByText(/Readability output will be saved/i)).toBeVisible({ timeout: 15_000 });

    // The fixture article's title and body paragraph render inside the modal.
    await expect(
      page.getByRole("heading", { name: /Art of Memory in Distributed Systems/i })
    ).toBeVisible();
    await expect(page.getByText(/Memory in a distributed system is less about storage/i)).toBeVisible();

    const extractedSnap = snap("03-readability-extracted");
    if (extractedSnap) await page.screenshot({ path: extractedSnap });
  });
});
