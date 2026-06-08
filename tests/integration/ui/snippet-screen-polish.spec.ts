import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedSnippet(uid: string): Promise<string> {
  const rows = (await supaInsert("snippets", [
    { user_id: uid, title: "Polish Test Snippet", body_markdown: "Para one.\n\nPara two.", position: 1 },
  ])) as { id: string }[];
  return rows[0].id;
}

test.describe("Snippet screen polish (PR4)", () => {
  let id: string;

  test.beforeEach(async ({ uid }) => {
    id = await seedSnippet(uid);
  });

  test("no type badge; Play/Edit are icon-only, in a row below the title (Edit left, Play right)", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    const title = page.locator("h1", { hasText: "Polish Test Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    // No "Snippet" type badge on the screen.
    await expect(page.getByText("Snippet", { exact: true })).toHaveCount(0);

    // Play and Edit are icon-only (no text labels).
    const play = page.getByTestId("snippet-play");
    const edit = page.getByTestId("snippet-edit-button");
    await expect(play).not.toContainText("Play");
    await expect(edit).not.toContainText("Edit");

    // Edit + Play sit in a row BELOW the title: both lower than the title,
    // Edit aligned left, Play aligned right (Play's left edge right of Edit's).
    const tb = await title.boundingBox();
    const eb = await edit.boundingBox();
    const pb = await play.boundingBox();
    expect(tb && eb && pb).toBeTruthy();
    expect(eb!.y).toBeGreaterThan(tb!.y + tb!.height - 1); // below the title
    expect(pb!.y).toBeGreaterThan(tb!.y + tb!.height - 1);
    expect(Math.abs(eb!.y - pb!.y)).toBeLessThan(8); // same row
    expect(pb!.x).toBeGreaterThan(eb!.x); // Play right of Edit
    // Edit hugs the left, Play hugs the right of the content column.
    expect(eb!.x).toBeLessThan(tb!.x + 24);
  });

  test("no Markdown/Raw-HTML view tabs in the viewer", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("view-markdown")).toHaveCount(0);
    await expect(page.getByTestId("view-html")).toHaveCount(0);
  });
});
