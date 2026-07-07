import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedItems(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Menu Test Item A", url: "https://example.com/a", position: 1, is_read: false },
    { user_id: uid, type: "link", title: "Menu Test Item B", url: "https://example.com/b", position: 2, is_read: false },
    { user_id: uid, type: "link", title: "Menu Test Item C", url: "https://example.com/c", position: 3, is_read: false },
  ]);
}

// Card actions moved from swipe/long-press to a 3-dots overflow menu (the iOS
// gesture-conflict fix). Hold is now reorder-only; a tap still opens the card.
test.describe("Card actions (3-dots menu)", () => {
  test.beforeEach(async ({ page, uid }) => {
    await seedItems(uid);
    await page.goto("/app");
    // First /-route hit cold-compiles in dev — allow generous time.
    await expect(page.locator('[data-testid="item-card"]').first()).toBeVisible({
      timeout: 20_000,
    });
  });

  test("tapping a link card opens its URL in a new tab", async ({ page }) => {
    const card = page.locator('[data-testid="item-card"]').first();
    const [popup] = await Promise.all([page.waitForEvent("popup"), card.click()]);
    expect(popup.url()).toContain("example.com");
    await popup.close();
  });

  test("tapping the 3-dots button opens the menu and does NOT open the card", async ({ page }) => {
    const card = page.locator('[data-testid="item-card"]').first();
    let popupOpened = false;
    page.on("popup", () => (popupOpened = true));

    await card.getByTestId("card-menu-button").click();
    await expect(card.getByTestId("card-menu")).toBeVisible();
    expect(popupOpened).toBe(false);
  });

  test("menu → Archive removes the item from the active list", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();
    expect(initial).toBeGreaterThan(0);

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-archive").click();

    await expect(cards).toHaveCount(initial - 1, { timeout: 5_000 });
  });

  // Delete is destructive and irreversible, so it must never fire from a single
  // accidental tap — a confirmation dialog stands between the menu item and the
  // actual delete. (Archive, above, stays one-tap because it's reversible.)
  test("menu → Delete asks for confirmation and does NOT remove the item until confirmed", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();
    expect(initial).toBeGreaterThan(0);

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-delete").click();

    // A confirmation dialog appears; the item is still in the list.
    await expect(page.getByTestId("confirm-dialog")).toBeVisible({ timeout: 5_000 });
    await expect(cards).toHaveCount(initial);
  });

  test("menu → Delete → Confirm removes the item from the active list", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-delete").click();
    await page.getByTestId("confirm-dialog-confirm").click();

    await expect(cards).toHaveCount(initial - 1, { timeout: 5_000 });
  });

  test("menu → Delete → Cancel leaves the item untouched", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-delete").click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible({ timeout: 5_000 });

    await page.getByTestId("confirm-dialog-cancel").click();

    // Dialog dismissed, nothing deleted.
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(cards).toHaveCount(initial);
  });

  test("menu → Share opens the share sheet", async ({ page }) => {
    const first = page.locator('[data-testid="item-card"]').first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-share").click();

    await expect(page.getByTestId("share-sheet")).toBeVisible({ timeout: 5_000 });
  });

  test("an open menu layers above the next card (its ⋯ button doesn't poke through)", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    await cards.first().getByTestId("card-menu-button").click();
    await expect(page.getByTestId("card-menu").first()).toBeVisible();

    // The dropdown overlaps the second card. At the second card's ⋯ button
    // location the topmost element must belong to the OPEN menu (its z-50 escapes
    // the per-card stacking context) — not the second card's own ⋯ button.
    const hit = await page.evaluate(() => {
      const all = [...document.querySelectorAll("[data-testid=item-card]")];
      const btn2 = all[1].querySelector("[data-testid=card-menu-button]") as HTMLElement;
      const r = btn2.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { inMenu: !!top?.closest("[data-testid=card-menu]"), isCard2Button: btn2.contains(top) };
    });
    expect(hit.inMenu).toBe(true);
    expect(hit.isCard2Button).toBe(false);
  });
});
