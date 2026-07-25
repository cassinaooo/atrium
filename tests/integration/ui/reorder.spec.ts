import { test, expect, supaInsert } from "./_fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// REORDER DOMAIN — drag-to-reorder across the merged Collection: Articles,
// Passages, cross-type, and the touch (hold-drag) path. All persist via the
// unified /api/collection/reorder endpoint and re-derive order from
// collection_position on reload.
//
// Consolidated from: drag-reorder · snippet-reorder · touch-reorder + the
// cross-type case relocated from collection.spec.ts. Per-worker isolation
// (see _fixtures.ts): clean slate per test. Reseed in beforeEach so a CI retry
// starts from a known state, not a prior reorder-mutated leftover.
// ─────────────────────────────────────────────────────────────────────────────

// ── Articles (mouse drag) ──────────────────────────────────────────────────────
async function seedItems(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Drag Item Alpha", url: "https://example.com/alpha", position: 1, collection_position: 1, is_read: false },
    { user_id: uid, type: "link", title: "Drag Item Beta", url: "https://example.com/beta", position: 2, collection_position: 2, is_read: false },
    { user_id: uid, type: "link", title: "Drag Item Gamma", url: "https://example.com/gamma", position: 3, collection_position: 3, is_read: false },
  ]);
}

test.describe("Reorder — Articles (mouse drag)", () => {
  test.beforeEach(async ({ uid }) => {
    await seedItems(uid);
  });

  // Drags item 3 (Gamma) to position 1 and asserts both DOM order and the
  // /api/collection/reorder write reflect the new order (dnd-kit SortableContext).
  test("drag item 3 to position 1 reorders DOM and persists to API", async ({ page }) => {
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
      (resp) => resp.url().includes("/app/api/collection/reorder") && resp.status() === 200,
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
      await page.mouse.move(dragX, dragStartY - 15 + ((dropY - (dragStartY - 15)) * i) / steps);
    }
    await page.mouse.up();

    // Optimistic UI must reflect new order immediately
    await expect(cards.nth(0)).toContainText("Drag Item Gamma", { timeout: 3_000 });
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

  // Visual regression: the item card in idle state (no drag active) must look
  // pixel-identical to the committed baseline — DnD adds no idle-state chrome.
  test("item card idle appearance is unchanged after DnD is enabled", async ({ page }) => {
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

// ── Passages (mouse drag) ──────────────────────────────────────────────────────
async function seedSnippets(uid: string) {
  await supaInsert("snippets", [
    { user_id: uid, title: "Snip Alpha", body_markdown: "alpha body", position: 1, collection_position: 1 },
    { user_id: uid, title: "Snip Beta", body_markdown: "beta body", position: 2, collection_position: 2 },
    { user_id: uid, title: "Snip Gamma", body_markdown: "gamma body", position: 3, collection_position: 3 },
  ]);
}

test.describe("Reorder — Passages (mouse drag)", () => {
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

// ── Cross-type (mouse drag) ────────────────────────────────────────────────────
// A passage can be dragged above an article and vice-versa in the merged list.
async function seedCross(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "An Article", url: "https://example.com/a", position: 1, collection_position: 2, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "A Passage", body_markdown: "Some words to read aloud here.", position: 1, collection_position: 1, archival_status: "active" },
  ]);
}

test.describe("Reorder — cross-type (mouse drag)", () => {
  test.beforeEach(async ({ uid }) => {
    await seedCross(uid);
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

// ── Touch (hold-drag) ──────────────────────────────────────────────────────────
// A 500ms hold then drag must move a card (the regression that broke when
// PointerSensor + TouchSensor both bound on touch, and when the iOS long-press
// selected text). Driven via CDP touch events so it exercises the real
// TouchSensor path, not the mouse path. Scoped test.use so mobile emulation
// doesn't leak into the mouse-drag tests above.
async function seedTouchItems(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Alpha card", url: "https://a.example.com", position: 1, collection_position: 1, is_read: false, archival_status: "active" },
    { user_id: uid, type: "link", title: "Beta card", url: "https://b.example.com", position: 2, collection_position: 2, is_read: false, archival_status: "active" },
    { user_id: uid, type: "link", title: "Gamma card", url: "https://c.example.com", position: 3, collection_position: 3, is_read: false, archival_status: "active" },
  ]);
}

test.describe("Reorder — touch (hold-drag)", () => {
  test.use({ viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true });

  test("a touch hold-drag reorders a card (no PointerSensor/selection interference)", async ({ page, uid }) => {
    test.setTimeout(60_000);
    await seedTouchItems(uid);
    await page.goto("/app");
    const cards = page.getByTestId("item-card");
    await expect(cards.first()).toBeVisible({ timeout: 20_000 });

    const labels = () =>
      page.$$eval("[data-testid=item-card]", (els) =>
        els.map((e) => (e.textContent || "").match(/Alpha|Beta|Gamma/)?.[0] ?? "?")
      );
    expect(await labels()).toEqual(["Alpha", "Beta", "Gamma"]);

    const cdp = await page.context().newCDPSession(page);
    const a = (await cards.nth(0).boundingBox())!;
    const third = (await cards.nth(2).boundingBox())!;
    const sx = a.x + a.width / 2;
    const sy = a.y + a.height / 2;
    const ty = third.y + third.height * 0.75;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

    // Hold still past the 500ms TouchSensor delay, then drag down past Gamma.
    await touch("touchStart", sx, sy);
    await page.waitForTimeout(650);
    for (let i = 1; i <= 14; i++) {
      await touch("touchMove", sx, sy + ((ty - sy) * i) / 14);
      await page.waitForTimeout(35);
    }
    await touch("touchEnd", sx, ty);

    // Alpha moved to the bottom.
    await expect.poll(labels, { timeout: 5_000 }).toEqual(["Beta", "Gamma", "Alpha"]);
  });
});
