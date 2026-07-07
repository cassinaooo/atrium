import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedItems(uid: string) {
  await supaInsert("items", [
    {
      user_id: uid,
      type: "link",
      title: "Active Archive Test Item",
      url: "https://example.com/active",
      position: 1,
      is_read: false,
      archival_status: "active",
    },
    {
      user_id: uid,
      type: "link",
      title: "Archived Archive Test Item",
      url: "https://example.com/archived",
      position: 2,
      is_read: false,
      archival_status: "archived",
    },
  ]);
}

test.describe("Archived view", () => {
  test.beforeEach(async ({ page, uid }) => {
    await seedItems(uid);
    await page.goto("/app");
    await expect(page.locator('[data-testid="item-card"]').first()).toBeVisible({ timeout: 10_000 });
  });

  test("active tab shows only active items", async ({ page }) => {
    await expect(page.getByText("Active Archive Test Item")).toBeVisible();
    await expect(page.getByText("Archived Archive Test Item")).not.toBeVisible();
  });

  test("archive tab shows only archived items", async ({ page }) => {
    await page.locator('[data-testid="tab-archive"]').click();

    await expect(page.getByText("Archived Archive Test Item")).toBeVisible({ timeout: 20_000 }); // first hit to the /archive route lazy-compiles
    await expect(page.getByText("Active Archive Test Item")).not.toBeVisible();
  });

  test("archive tab shows empty state when no archived items exist (after restoring)", async ({ page }) => {
    await page.locator('[data-testid="tab-archive"]').click();
    await expect(page.getByText("Archived Archive Test Item")).toBeVisible({ timeout: 20_000 }); // first hit to the /archive route lazy-compiles

    // Restore via the 3-dots menu (labeled "Restore" in the Archive tab).
    const card = page.locator('[data-testid="item-card"]').first();
    await card.getByTestId("card-menu-button").click();
    await card.getByTestId("card-menu-archive").click();

    await expect(page.locator('[data-testid="item-card"]')).toHaveCount(0, { timeout: 5_000 });
    await expect(page.getByText("Nothing archived yet")).toBeVisible();
  });
});
