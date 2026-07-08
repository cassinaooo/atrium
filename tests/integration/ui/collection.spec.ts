import { test, expect, supaInsert } from "./_fixtures";

// The merged "Collection" home shows links (Articles) and snippets (Passages) in
// ONE list, ordered by the unified collection_position, and supports CROSS-TYPE
// drag-reorder (a passage can be dragged above an article and vice-versa). Per-
// worker isolation (see _fixtures.ts): clean slate per test.
async function seedBoth(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "An Article", url: "https://example.com/a", position: 1, collection_position: 2, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "A Passage", body_markdown: "Some words to read aloud here.", position: 1, collection_position: 1, archival_status: "active" },
  ]);
}

test.describe("Merged Collection", () => {
  test.beforeEach(async ({ uid }) => {
    await seedBoth(uid);
  });

  test("shows links and snippets in one list, tagged ARTICLE / PASSAGE", async ({ page }) => {
    await page.goto("/app");
    const list = page.getByTestId("collection-list");
    await expect(list).toBeVisible({ timeout: 20_000 });

    // Both kinds are in the SAME list.
    await expect(list.getByTestId("item-card")).toHaveCount(1);
    await expect(list.getByTestId("snippet-card")).toHaveCount(1);

    // Each carries its kind tag.
    await expect(list.getByText("Article", { exact: true })).toBeVisible();
    await expect(list.getByText("Passage", { exact: true })).toBeVisible();

    // The compose FAB (writes a new passage) is present.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
  });

  test("a passage only has a play-ring; an article opens externally (no play-ring)", async ({ page }) => {
    await page.goto("/app");
    const passage = page.getByTestId("snippet-card");
    const article = page.getByTestId("item-card");
    await expect(passage).toBeVisible({ timeout: 20_000 });

    // The play-ring lives on the passage row, never the article row. It's a
    // pointer-only affordance (aria-hidden — the card is one screen-reader stop,
    // see a11y-collection.spec.ts), so assert on the visible element, not its role.
    await expect(passage.locator(".play-chip")).toBeVisible();
    await expect(article.locator(".play-chip")).toHaveCount(0);
  });

  test("cross-type drag reorders the merged list and persists", async ({ page }) => {
    await page.goto("/app");
    const cards = page.locator('[data-testid="item-card"], [data-testid="snippet-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 20_000 });
    // Initial order: Passage (cp 1) above Article (cp 2).
    await expect(cards.nth(0)).toContainText("A Passage");
    await expect(cards.nth(1)).toContainText("An Article");

    const top = (await cards.nth(0).boundingBox())!;
    const bottom = (await cards.nth(1).boundingBox())!;
    const x = bottom.x + bottom.width / 2;
    const startY = bottom.y + bottom.height / 2;

    const reordered = page.waitForResponse(
      (r) => r.url().includes("/app/api/collection/reorder") && r.status() === 200,
      { timeout: 15_000 }
    );
    // Drag the Article above the Passage.
    await page.mouse.move(x, startY);
    await page.mouse.down();
    await page.mouse.move(x, startY - 15);
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(x, startY - 15 + ((top.y + 2 - (startY - 15)) * i) / 20);
    }
    await page.mouse.up();

    await expect(cards.nth(0)).toContainText("An Article", { timeout: 3_000 });
    await expect(cards.nth(1)).toContainText("A Passage");
    await reordered;

    // Persists across a reload (re-derived from collection_position).
    await page.reload();
    await expect(cards.nth(0)).toContainText("An Article", { timeout: 10_000 });
    await expect(cards.nth(1)).toContainText("A Passage");
  });
});
