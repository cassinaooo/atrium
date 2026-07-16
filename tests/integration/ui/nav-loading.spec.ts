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
    await page.goto("/app");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });
    // The app header is the first <nav>; it must not contain the old title.
    const header = page.locator("nav").first();
    await expect(header).not.toContainText("Reader");
    await expect(page.getByRole("heading", { name: "Reader" })).toHaveCount(0);
  });

  test("the snippet screen shows a back button that returns to the list", async ({ page }) => {
    await page.goto("/app/snippets");
    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 20_000 });
    const back = page.getByTestId("back-button");
    await expect(back).toBeVisible();

    await back.click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 10_000 });
  });

  test("the list shows a skeleton while data is loading", async ({ page, context }) => {
    // Delay the items fetch so the loading skeleton is observable. Use
    // `context.route` (NOT `page.route`): once the service worker controls the
    // page it serves /api/items network-first, and a `page.route` delay never
    // reaches the SW's OWN fetch (only context.route does — same gotcha the
    // offline specs rely on). Delaying at the context level applies whether or
    // not the SW is in control, so the skeleton is observable either way.
    await context.route("**/api/items**", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });

    await page.goto("/app");
    // Skeleton appears before the data resolves…
    const skeleton = page.getByTestId("list-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 20_000 });
    // …driven by the dialed-up `skeleton-pulse` animation, not Tailwind's stock
    // `animate-pulse` (verifies the custom CSS actually compiled + applied), and
    // anchored to the document-timeline origin (startTime 0) by SkeletonPulseSync
    // so the loading.tsx → client-list handoff doesn't restart the pulse.
    const pulse = await skeleton
      .locator(":scope > div")
      .first()
      .evaluate((el) => {
        const a = el.getAnimations().find(
          (x) => (x as CSSAnimation).animationName === "skeleton-pulse",
        );
        return { name: (a as CSSAnimation)?.animationName, startTime: a?.startTime };
      });
    expect(pulse.name).toBe("skeleton-pulse");
    expect(pulse.startTime).toBe(0);
    // …then the real card replaces it.
    await expect(page.getByTestId("item-card").first()).toBeVisible({ timeout: 20_000 });
    await expect(skeleton).toHaveCount(0);
  });
});
