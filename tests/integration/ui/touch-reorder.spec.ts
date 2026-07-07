import { test, expect, supaInsert } from "./_fixtures";

// Reorder-by-touch: a 500ms hold then drag must move a card (the regression
// that broke when PointerSensor + TouchSensor both bound on touch, and when the
// iOS long-press selected text). Driven via CDP touch events so it exercises the
// real TouchSensor path, not the mouse path.
//
// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedItems(uid: string) {
  // Seed collection_position so the merged Collection's order is deterministic
  // (it sorts by collection_position, not the per-type position).
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Alpha card", url: "https://a.example.com", position: 1, collection_position: 1, is_read: false, archival_status: "active" },
    { user_id: uid, type: "link", title: "Beta card", url: "https://b.example.com", position: 2, collection_position: 2, is_read: false, archival_status: "active" },
    { user_id: uid, type: "link", title: "Gamma card", url: "https://c.example.com", position: 3, collection_position: 3, is_read: false, archival_status: "active" },
  ]);
}

test.use({ viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true });

test("a touch hold-drag reorders a card (no PointerSensor/selection interference)", async ({ page, uid }) => {
  test.setTimeout(60_000);
  await seedItems(uid);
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
