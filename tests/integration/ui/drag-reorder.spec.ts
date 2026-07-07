import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed. The order
// assertions stay valid because this worker's user owns exactly these 3 items.
// The merged Collection orders by collection_position (the unified cross-type
// key), NOT the per-type position — seed it explicitly for a deterministic order.
async function seedItems(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Drag Item Alpha", url: "https://example.com/alpha", position: 1, collection_position: 1, is_read: false },
    { user_id: uid, type: "link", title: "Drag Item Beta", url: "https://example.com/beta", position: 2, collection_position: 2, is_read: false },
    { user_id: uid, type: "link", title: "Drag Item Gamma", url: "https://example.com/gamma", position: 3, collection_position: 3, is_read: false },
  ]);
}

test.describe("Drag to reorder", () => {
  // Reseed before EACH test so a CI retry starts from a known state, not the
  // mutated leftovers of a prior (reorder-mutating) run.
  test.beforeEach(async ({ uid }) => {
    await seedItems(uid);
  });

  // ── Functional test ────────────────────────────────────────────────────────
  // Drags item 3 (Gamma) to position 1 and asserts both DOM order and the
  // API /api/items response reflect the new order.  Fails now because there is
  // no drag handler; will pass after dnd-kit SortableContext is wired in.
  test("drag item 3 to position 1 reorders DOM and persists to API", async ({
    page,
  }) => {
    await page.goto("/app");
    const cards = page.locator('[data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // Confirm initial order
    await expect(cards.nth(0)).toContainText("Drag Item Alpha");
    await expect(cards.nth(1)).toContainText("Drag Item Beta");
    await expect(cards.nth(2)).toContainText("Drag Item Gamma");

    const box3 = await cards.nth(2).boundingBox();
    const box1 = await cards.nth(0).boundingBox();
    if (!box3 || !box1) throw new Error("Could not get card bounding boxes");

    const dragX = box3.x + box3.width / 2;
    const dragStartY = box3.y + box3.height / 2;
    // Drop target: above the centre of card 1 so the sort detects it as "before"
    const dropY = box1.y + 4;

    // Listen for the reorder POST BEFORE triggering the drag so we can wait
    // for it to complete regardless of server compilation latency (first-run
    // Next.js builds can take several seconds).
    const reorderDone = page.waitForResponse(
      (resp) =>
        resp.url().includes("/app/api/collection/reorder") && resp.status() === 200,
      { timeout: 15_000 }
    );

    // Simulate desktop mouse drag: mousedown → move past activation threshold
    // → sweep to drop target → mouseup.  MouseSensor activates after 10px.
    await page.mouse.move(dragX, dragStartY);
    await page.mouse.down();
    // Cross the 10px activation threshold
    await page.mouse.move(dragX, dragStartY - 15);
    // Sweep to the drop position in small steps
    const steps = 25;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(
        dragX,
        dragStartY - 15 + ((dropY - (dragStartY - 15)) * i) / steps
      );
    }
    await page.mouse.up();

    // Optimistic UI must reflect new order immediately
    await expect(cards.nth(0)).toContainText("Drag Item Gamma", {
      timeout: 3_000,
    });
    await expect(cards.nth(1)).toContainText("Drag Item Alpha");
    await expect(cards.nth(2)).toContainText("Drag Item Beta");

    // Wait for the server write, then verify persistence: a fresh load
    // re-derives the merged order from collection_position.
    await reorderDone;
    await page.reload();
    await expect(cards.nth(0)).toContainText("Drag Item Gamma", { timeout: 10_000 });
    await expect(cards.nth(1)).toContainText("Drag Item Alpha");
    await expect(cards.nth(2)).toContainText("Drag Item Beta");
  });

  // ── Visual regression test ─────────────────────────────────────────────────
  // Captures the item card in idle state (no drag active) and compares it to
  // the committed baseline.  This is the hard-constraint assertion: the card
  // must look pixel-identical before and after DnD is layered on top.
  //
  // FIRST RUN: run with --update-snapshots to create the baseline before the
  // DnD implementation lands.  Subsequent runs compare without updating.
  test("item card idle appearance is unchanged after DnD is enabled", async ({
    page,
  }) => {
    // The pixel baseline was captured with the link-saving AddItemBar present at
    // the top of home; it's now behind the default-OFF "Links" flag (see
    // links-flag.spec.ts). Enable it so the card sits at its baseline Y (an absent
    // bar shifts the row up ~1px and fails the snapshot), and wait for the bar to
    // render before shooting so the layout has settled.
    await page.addInitScript(`localStorage.setItem("links.enabled", "true");`);
    await page.goto("/app");
    await expect(page.getByPlaceholder(/Paste a link/)).toBeVisible({ timeout: 10_000 });
    const card = page.locator('[data-testid="item-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    // Belt-and-suspenders: also assert programmatically that no transform or
    // opacity is applied to the card wrapper in idle state.
    const styles = await card.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return {
        transform: cs.transform,
        opacity: cs.opacity,
        boxShadow: cs.boxShadow,
        border: cs.border,
        borderRadius: cs.borderRadius,
      };
    });
    expect(styles.transform).toBe("none");
    expect(styles.opacity).toBe("1");

    // Pixel-level snapshot comparison of the Atrium card row. (No date is shown
    // on collection rows, so nothing daily-changing to mask.)
    await expect(card).toHaveScreenshot("item-card-idle.png", {
      maxDiffPixelRatio: 0.01,
    });
  });
});
