import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seed(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Nav Test Link", url: "https://example.com/n", position: 1, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "Nav Test Snippet", body_markdown: "First paragraph.\n\nSecond paragraph.", position: 1, archival_status: "active" },
  ]);
}

test.describe("Top bar + loading states (PR3)", () => {
  test.beforeEach(async ({ uid }) => {
    await seed(uid);
  });

  test("the top bar no longer shows the 'Reader' word-mark", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });
    // The app header is the first <nav>; it must not contain the old title.
    const header = page.locator("nav").first();
    await expect(header).not.toContainText("Reader");
    await expect(page.getByRole("heading", { name: "Reader" })).toHaveCount(0);
  });

  test("the snippet screen shows a back button that returns to the list", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 20_000 });
    const back = page.getByTestId("back-button");
    await expect(back).toBeVisible();

    await back.click();
    await expect(page).toHaveURL(/\/snippets$/, { timeout: 10_000 });
  });

  test("the home list is server-rendered — no skeleton or client refetch on first paint", async ({ page }) => {
    // The list is now SSR'd (page.tsx fetches the items and seeds the provider), so
    // the home screen must render the seeded card WITHOUT ever calling /api/items.
    // Block that endpoint to prove there's no first-paint client refetch.
    let itemsFetched = false;
    await page.route("**/api/items**", async (route) => {
      itemsFetched = true;
      await route.abort();
    });

    await page.goto("/");
    // The SSR'd card is present; no loading skeleton, no /api/items round trip.
    await expect(page.getByTestId("item-card").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("list-skeleton")).toHaveCount(0);
    expect(itemsFetched).toBe(false);
  });
});
