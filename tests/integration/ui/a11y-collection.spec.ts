import { test, expect, supaInsert } from "./_fixtures";

// Accessibility of the Collection home, encoding the feedback from the TalkBack
// UX walkthrough (see PR description for per-item video timestamps):
//   - Each card is ONE atomic screen-reader stop (not a pile of separate stops:
//     the ¶ glyph, the title link, the "Listen" chip, and the "More actions"
//     button were each focusable). [video 03:04–06:31]
//   - The card's accessible NAME is a clean readout — "Passage: {title}.
//     {N} minute listen." — instead of TalkBack reading the decorative glyph
//     ("paragraph mark") and inline styling ("21 pixels color brown"). [01:18–06:36]
//   - The masthead "Atrium · Collection" chrome is not announced on top of the
//     page's own <h1>, so "Collection" is heard once, not twice. [01:53, 03:32]
async function seedBoth(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "An Article", url: "https://example.com/a", position: 1, collection_position: 2, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "A Passage", body_markdown: "Some words to read aloud here.", position: 1, collection_position: 1, archival_status: "active" },
  ]);
}

test.describe("Collection accessibility", () => {
  test.beforeEach(async ({ uid }) => {
    await seedBoth(uid);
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

    // The ¶ thumbnail glyph is decorative — visible, but not announced.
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

  test("an article card is also a single screen-reader stop", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("item-card");
    await expect(card).toBeVisible({ timeout: 20_000 });

    // Clean readout: type, title, host.
    await expect(card.getByRole("link", { name: "Article: An Article. example.com." })).toBeVisible();

    // Atomic like a passage: no separate "More actions" stop (the 3-dot menu is
    // pointer-only), exactly one link node, no button in the a11y tree.
    await expect(card.getByRole("button", { name: "More actions" })).toHaveCount(0);
    await expect(card.getByRole("link")).toHaveCount(1);
    await expect(card.getByRole("button")).toHaveCount(0);
    // The menu is still there for pointer users, just keyboard-skipped + AT-hidden.
    const menuBtn = card.getByTestId("card-menu-button");
    await expect(menuBtn).toBeVisible();
    await expect(menuBtn).toHaveAttribute("tabindex", "-1");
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
