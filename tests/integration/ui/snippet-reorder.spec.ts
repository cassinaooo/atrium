import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
//
// Passages live in the merged Collection now, which orders by collection_position
// (the unified cross-type key), NOT the per-type position — so seed it explicitly
// for a deterministic Alpha/Beta/Gamma order, and reorder writes it via the
// cross-type /api/collection/reorder endpoint.
async function seedSnippets(uid: string) {
  await supaInsert("snippets", [
    { user_id: uid, title: "Snip Alpha", body_markdown: "alpha body", position: 1, collection_position: 1 },
    { user_id: uid, title: "Snip Beta", body_markdown: "beta body", position: 2, collection_position: 2 },
    { user_id: uid, title: "Snip Gamma", body_markdown: "gamma body", position: 3, collection_position: 3 },
  ]);
}

test.describe("Passage drag to reorder (merged Collection)", () => {
  test.beforeEach(async ({ uid }) => {
    await seedSnippets(uid);
  });

  test("drag passage 3 to position 1 reorders DOM and persists across reload", async ({ page }) => {
    await page.goto("/app");
    const cards = page.locator('[data-testid="snippet-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    await expect(cards.nth(0)).toContainText("Snip Alpha");
    await expect(cards.nth(1)).toContainText("Snip Beta");
    await expect(cards.nth(2)).toContainText("Snip Gamma");

    const box3 = await cards.nth(2).boundingBox();
    const box1 = await cards.nth(0).boundingBox();
    if (!box3 || !box1) throw new Error("Could not get card bounding boxes");

    const dragX = box3.x + box3.width / 2;
    const dragStartY = box3.y + box3.height / 2;
    const dropY = box1.y + 4;

    const reorderDone = page.waitForResponse(
      (resp) => resp.url().includes("/app/api/collection/reorder") && resp.status() === 200,
      { timeout: 15_000 }
    );

    // Desktop MouseSensor activates after 10px movement.
    await page.mouse.move(dragX, dragStartY);
    await page.mouse.down();
    await page.mouse.move(dragX, dragStartY - 15);
    const steps = 25;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(dragX, dragStartY - 15 + ((dropY - (dragStartY - 15)) * i) / steps);
    }
    await page.mouse.up();

    await expect(cards.nth(0)).toContainText("Snip Gamma", { timeout: 3_000 });
    await expect(cards.nth(1)).toContainText("Snip Alpha");
    await expect(cards.nth(2)).toContainText("Snip Beta");

    await reorderDone;

    // Persistence: a fresh load re-derives the order from collection_position.
    await page.reload();
    await expect(cards.nth(0)).toContainText("Snip Gamma", { timeout: 10_000 });
    await expect(cards.nth(1)).toContainText("Snip Alpha");
    await expect(cards.nth(2)).toContainText("Snip Beta");
  });
});
