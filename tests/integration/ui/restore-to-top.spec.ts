import { test, expect, supaInsert } from "./_fixtures";

// Regression: restoring an item from the archive must land it at the TOP of the
// active list, not wherever its stale pre-archive position would bury it.
// See PATCH /api/items/[id] (getTopPosition on reactivation).
//
// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.

// Three active items at positions 0/1/2, plus an archived item whose OLD position
// (1.5) sits in the MIDDLE — so a naive restore would drop it third, not on top.
async function seed(uid: string) {
  await supaInsert("items", [
    // collection_position mirrors position so the merged Collection order is
    // deterministic (A,B,C) — restore must drop Z above all of them.
    { user_id: uid, type: "link", title: "Active A", url: "https://example.com/a", position: 0, collection_position: 0, archival_status: "active" },
    { user_id: uid, type: "link", title: "Active B", url: "https://example.com/b", position: 1, collection_position: 1, archival_status: "active" },
    { user_id: uid, type: "link", title: "Active C", url: "https://example.com/c", position: 2, collection_position: 2, archival_status: "active" },
    { user_id: uid, type: "link", title: "Restored Z", url: "https://example.com/z", position: 1.5, collection_position: 1.5, archival_status: "archived" },
  ]);
}

test("restoring an archived item moves it to the top of the active list", async ({ page, uid }) => {
  await seed(uid);

  // Open the Archive tab and find the archived card.
  await page.goto("/app/archive");
  await expect(page.getByText("Restored Z")).toBeVisible({ timeout: 20_000 }); // /archive lazy-compiles on first hit

  // Restore via the 3-dots menu ("Restore" in the Archive tab). Wait for the
  // PATCH to land so the active-list refetch can't race the write.
  const card = page.locator('[data-testid="item-card"]').first();
  const patched = page.waitForResponse(
    (r) => r.url().includes("/app/api/items/") && r.request().method() === "PATCH",
    { timeout: 20_000 }
  );
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-archive").click();
  await patched;
  await expect(page.locator('[data-testid="item-card"]')).toHaveCount(0, { timeout: 10_000 });

  // Back to the active (Links) list: the restored item is now FIRST, ahead of
  // its old neighbours (its pre-archive position 1.5 would have put it 3rd).
  await page.getByTestId("tab-active").click();
  const cards = page.locator('[data-testid="item-card"]');
  await expect(cards.nth(0)).toContainText("Restored Z", { timeout: 20_000 });
  await expect(cards.nth(1)).toContainText("Active A");
  await expect(cards.nth(2)).toContainText("Active B");
  await expect(cards.nth(3)).toContainText("Active C");
});
