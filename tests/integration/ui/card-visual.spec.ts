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

  test("link cards show a thumbnail and no 'Link' type badge", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("item-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // A square site-logo thumbnail is present.
    await expect(card.getByTestId("card-thumbnail")).toBeVisible();

    // The 'Link' type badge is gone (type is inferrable from the URL footer).
    await expect(card.getByText("Link", { exact: true })).toHaveCount(0);
    // The hostname footer still surfaces the URL.
    await expect(card).toContainText("example.com");
  });

  test("snippet cards show a thumbnail and no 'Snippet' type badge", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.getByTestId("snippet-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    await expect(card.getByTestId("card-thumbnail")).toBeVisible();
    await expect(card.getByText("Snippet", { exact: true })).toHaveCount(0);
    // Stats footer (word count / listen time) stands in for the type.
    await expect(card).toContainText("min listen");
  });

  test("card title renders on a single line (truncate, no wrap)", async ({ page }) => {
    await page.goto("/");
    const title = page
      .getByTestId("item-card")
      .first()
      .locator("span.truncate")
      .first();
    await expect(title).toBeVisible({ timeout: 20_000 });

    // whitespace-nowrap (from Tailwind's `truncate`) keeps it to one line.
    await expect(title).toHaveCSS("white-space", "nowrap");
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
  });
});
