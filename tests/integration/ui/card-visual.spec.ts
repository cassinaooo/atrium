import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedItems(uid: string) {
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
    await seedItems(uid);
  });

  test("link cards show a thumbnail and an ARTICLE type tag (no 'Link' badge)", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("item-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // A square thumbnail is present (favicon img, or a glyph tile on a miss).
    await expect(card.locator(".thumb, .thumb-glyph")).toBeVisible();

    // The old 'Link' badge is gone; the kind is shown as an ARTICLE tag + host.
    await expect(card.getByText("Link", { exact: true })).toHaveCount(0);
    await expect(card.getByText("Article", { exact: true })).toBeVisible();
    await expect(card).toContainText("example.com");
  });

  test("passage cards show a glyph and a PASSAGE type tag (no 'Snippet' badge)", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("snippet-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    await expect(card.locator(".thumb, .thumb-glyph")).toBeVisible();
    await expect(card.getByText("Snippet", { exact: true })).toHaveCount(0);
    await expect(card.getByText("Passage", { exact: true })).toBeVisible();
    // Listen-time meta stands in for the type.
    await expect(card).toContainText("min listen");
  });

  test("card title clamps to two lines (no overflow)", async ({ page }) => {
    await page.goto("/app");
    const title = page.getByTestId("item-card").first().locator(".card-title").first();
    await expect(title).toBeVisible({ timeout: 20_000 });

    // The Atrium card title is a 2-line clamp (-webkit-box + hidden overflow).
    await expect(title).toHaveCSS("overflow", "hidden");
    await expect(title).toHaveCSS("-webkit-line-clamp", "2");
  });
});
