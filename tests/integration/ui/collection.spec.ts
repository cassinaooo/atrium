import { test, expect, supaInsert } from "./_fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// COLLECTION DOMAIN — the merged home Collection: card structure, visuals, the
// 3-dots action menu, and the Archive tab (incl. restore-to-top).
//
// Consolidated from: collection · card-visual · item-card · archived-view ·
// restore-to-top (+ card-actions). Per-worker isolation (see _fixtures.ts): each
// test gets a clean slate, so no delete-all / serial mode.
//
// NOTE: cross-type drag-reorder lives in reorder.spec.ts (the reorder domain).
// ─────────────────────────────────────────────────────────────────────────────

// ── Merged Collection: links (Articles) + snippets (Passages) in ONE list ──────
async function seedCollection(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "An Article", url: "https://example.com/a", position: 1, collection_position: 2, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "A Passage", body_markdown: "Some words to read aloud here.", position: 1, collection_position: 1, archival_status: "active" },
  ]);
}

test.describe("Merged Collection", () => {
  test.beforeEach(async ({ uid }) => {
    await seedCollection(uid);
  });

  // One navigation covers the list structure, kind tags, the compose FAB, and the
  // play-ring affordance (passage-only) — all read-only assertions on /app.
  test("shows links and passages in one list, tagged, play-ring only on passages", async ({ page }) => {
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

    // The play-ring lives on the passage row, never the article row. It's a
    // pointer-only affordance (aria-hidden — the card is one screen-reader stop,
    // see a11y-collection.spec.ts), so assert on the visible element, not its role.
    const passage = page.getByTestId("snippet-card");
    const article = page.getByTestId("item-card");
    await expect(passage).toBeVisible({ timeout: 20_000 });
    await expect(passage.locator(".play-chip")).toBeVisible();
    await expect(article.locator(".play-chip")).toHaveCount(0);
  });
});

// ── Card visual refresh (thumbnails, kind tags, title clamp, no legacy handle) ─
async function seedCardVisual(uid: string) {
  await supaInsert("items", [
    {
      user_id: uid,
      type: "link",
      title: "A Reasonably Long Article Title That Should Be Truncated To One Line On The Card",
      url: "https://example.com/article",
      favicon_url: "https://example.com/favicon.ico",
      excerpt: "An excerpt that gives a little context about the linked article.",
      position: 1,
      is_read: false,
      archival_status: "active",
    },
  ]);
  await supaInsert("snippets", [
    {
      user_id: uid,
      title: "A Snippet With A Long Title That Also Should Be Truncated To One Single Line",
      body_markdown: "Some body text with several words to drive the word count footer.",
      position: 1,
      archival_status: "active",
    },
  ]);
}

test.describe("Card visual refresh (PR1)", () => {
  test.beforeEach(async ({ uid }) => {
    await seedCardVisual(uid);
  });

  // One navigation covers both card kinds' visuals, the 2-line title clamp, and
  // the guard that the removed drag-handle (folded in from item-card.spec.ts) is
  // gone — all read-only on /app.
  test("link + passage card visuals, title clamp, and no legacy drag handle", async ({ page }) => {
    await page.goto("/app");

    // Guard against a vacuous pass: confirm the home screen actually rendered first
    // (on a blank or errored page absence checks would also "pass").
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    const card = page.getByTestId("item-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // A square thumbnail is present (favicon img, or a glyph tile on a miss).
    await expect(card.locator(".thumb, .thumb-glyph")).toBeVisible();

    // The old 'Link' badge is gone; the kind is shown as an ARTICLE tag + host.
    await expect(card.getByText("Link", { exact: true })).toHaveCount(0);
    await expect(card.getByText("Article", { exact: true })).toBeVisible();
    await expect(card).toContainText("example.com");

    const snip = page.getByTestId("snippet-card").first();
    await expect(snip).toBeVisible({ timeout: 20_000 });
    await expect(snip.locator(".thumb, .thumb-glyph")).toBeVisible();
    await expect(snip.getByText("Snippet", { exact: true })).toHaveCount(0);
    await expect(snip.getByText("Passage", { exact: true })).toBeVisible();
    // Listen-time meta stands in for the type.
    await expect(snip).toContainText("min listen");

    // The Atrium card title is a 2-line clamp (-webkit-box + hidden overflow).
    const title = card.locator(".card-title").first();
    await expect(title).toBeVisible({ timeout: 20_000 });
    await expect(title).toHaveCSS("overflow", "hidden");
    await expect(title).toHaveCSS("-webkit-line-clamp", "2");

    // The legacy drag handle (a div with title="Drag to reorder" holding the ⠿
    // braille glyph) was removed — reorder is a long-press gesture now.
    await expect(page.locator('[title="Drag to reorder"]')).toHaveCount(0);
  });
});

// ── Card actions: the 3-dots overflow menu (Archive / Delete / Share) ──────────
// Card actions moved from swipe/long-press to a 3-dots overflow menu (the iOS
// gesture-conflict fix). Hold is now reorder-only; a tap still opens the card.
async function seedCardActions(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Menu Test Item A", url: "https://example.com/a", position: 1, is_read: false },
    { user_id: uid, type: "link", title: "Menu Test Item B", url: "https://example.com/b", position: 2, is_read: false },
    { user_id: uid, type: "link", title: "Menu Test Item C", url: "https://example.com/c", position: 3, is_read: false },
  ]);
}

test.describe("Card actions (3-dots menu)", () => {
  test.beforeEach(async ({ page, uid }) => {
    await seedCardActions(uid);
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

// ── Archive tab: filtering, empty state, and restore-to-top ────────────────────
async function seedArchive(uid: string) {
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
    await seedArchive(uid);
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

// Regression: restoring an item from the archive must land it at the TOP of the
// active list, not wherever its stale pre-archive position would bury it.
// See PATCH /api/items/[id] (getTopPosition on reactivation). (Folded in from
// restore-to-top.spec.ts — its own seed, so kept as a standalone test.)
async function seedRestore(uid: string) {
  await supaInsert("items", [
    // collection_position mirrors position so the merged Collection order is
    // deterministic (A,B,C) — restore must drop Z above all of them.
    { user_id: uid, type: "link", title: "Active A", url: "https://example.com/a", position: 0, collection_position: 0, archival_status: "active" },
    { user_id: uid, type: "link", title: "Active B", url: "https://example.com/b", position: 1, collection_position: 1, archival_status: "active" },
    { user_id: uid, type: "link", title: "Active C", url: "https://example.com/c", position: 2, collection_position: 2, archival_status: "active" },
    { user_id: uid, type: "link", title: "Restored Z", url: "https://example.com/z", position: 1.5, collection_position: 1.5, archival_status: "archived" },
  ]);
}

test.describe("Restore to top", () => {
  test("restoring an archived item moves it to the top of the active list", async ({ page, uid }) => {
    await seedRestore(uid);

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
});

// ── Collection accessibility (folded from a11y-collection.spec.ts) ─────────────
// Encoding the TalkBack UX walkthrough feedback: each card is ONE atomic
// screen-reader stop with a clean readout, decorative glyph/pointer controls are
// hidden from AT, articles keep a reachable actions menu, and the masthead chrome
// doesn't double-announce the page heading. Reuses seedCollection (An Article cp2 /
// A Passage cp1).
test.describe("Collection accessibility", () => {
  test.beforeEach(async ({ uid }) => {
    await seedCollection(uid);
  });

  test("a passage card is a single screen-reader stop with a clean readout", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("snippet-card");
    await expect(card).toBeVisible({ timeout: 20_000 });

    // ONE atomic stop, named "Passage: {title}. {N} minute listen." (TalkBack
    // appends "double tap to activate" from the role — never bake it in).
    const primary = card.getByRole("link", { name: "Passage: A Passage. 1 minute listen." });
    await expect(primary).toBeVisible();

    // The former separate stops are gone from the a11y tree:
    // - the redundant "Listen" play chip (opening the passage is how you listen).
    //   `exact` so it doesn't substring-match the card's own "…minute listen." name.
    await expect(card.getByRole("link", { name: "Listen", exact: true })).toHaveCount(0);
    // - the "More actions" button (a passage's actions live in the passage screen)
    await expect(card.getByRole("button", { name: "More actions" })).toHaveCount(0);

    // No other named link/button leaks in as a second stop.
    await expect(card.getByRole("link")).toHaveCount(1);
    await expect(card.getByRole("button")).toHaveCount(0);
  });

  test("the decorative glyph + pointer-only controls are hidden from assistive tech", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("snippet-card");
    await expect(card).toBeVisible({ timeout: 20_000 });

    // The speaker thumbnail glyph is decorative — visible, but not announced.
    const glyph = card.locator(".thumb-glyph");
    await expect(glyph).toBeVisible();
    await expect(glyph).toHaveAttribute("aria-hidden", "true");

    // The play chip stays for pointer users but is out of the a11y tree AND tab order.
    const play = card.locator(".play-chip");
    await expect(play).toBeVisible();
    await expect(play).toHaveAttribute("aria-hidden", "true");
    await expect(play).toHaveAttribute("tabindex", "-1");

    // The 3-dot menu likewise: present for pointer, keyboard-skipped, and out of
    // the a11y tree (its wrapper is aria-hidden — proven by the absent role, which
    // is the behaviour that matters, not which node carries the attribute).
    const menuBtn = card.getByTestId("card-menu-button");
    await expect(menuBtn).toBeVisible();
    await expect(menuBtn).toHaveAttribute("tabindex", "-1");
    await expect(card.getByRole("button", { name: "More actions" })).toHaveCount(0);
  });

  test("an article card keeps its actions menu reachable to screen readers", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("item-card");
    await expect(card).toBeVisible({ timeout: 20_000 });

    // Clean readout: type, title, host.
    await expect(card.getByRole("link", { name: "Article: An Article. example.com." })).toBeVisible();

    // Unlike a passage, an external link has no in-app screen that hosts its
    // Share/Archive/Delete — so the overflow menu MUST stay in the a11y tree, or
    // screen-reader users could never manage a saved link.
    await expect(card.getByRole("button", { name: "More actions" })).toBeVisible();
  });

  test("the masthead chrome does not double-announce the page heading", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByTestId("collection-list")).toBeVisible({ timeout: 20_000 });

    // Exactly one accessible "Collection" heading (the page <h1>), not two.
    await expect(page.getByRole("heading", { name: "Collection" })).toHaveCount(1);

    // The visible "Atrium · Collection" masthead text still renders, but is
    // hidden from assistive tech so it isn't read on top of the heading + nav.
    const mastheadTitle = page.getByTestId("masthead-title");
    await expect(mastheadTitle).toBeVisible();
    await expect(mastheadTitle).toHaveAttribute("aria-hidden", "true");
  });

  test("the top bar no longer carries an account avatar / user menu", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByTestId("collection-list")).toBeVisible({ timeout: 20_000 });

    // The avatar menu was removed (it duplicated the Settings tab); Sign off moved
    // into Settings. The masthead is now just the title — no account control.
    await expect(page.getByTestId("user-avatar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /account menu|user menu/i })).toHaveCount(0);
    await expect(page.locator("header.masthead").getByRole("button")).toHaveCount(0);
  });
});
