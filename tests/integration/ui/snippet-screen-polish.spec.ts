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

  test("no type badge; Listen (accent) + Refine primary, Edit an icon below the title", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
    const title = page.locator("h1", { hasText: "Polish Test Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    // No "Snippet" type badge on the screen.
    await expect(page.getByText("Snippet", { exact: true })).toHaveCount(0);

    // Primary actions: a bronze Listen + a ghost Refine; Edit is an icon button.
    const listen = page.getByTestId("snippet-play");
    const refine = page.getByTestId("snippet-refine");
    const edit = page.getByTestId("snippet-edit-button");
    await expect(listen).toContainText("Listen");
    await expect(refine).toContainText("Refine");
    await expect(edit).not.toContainText("Edit"); // icon-only

    // All sit below the title.
    const tb = (await title.boundingBox())!;
    for (const b of [listen, refine, edit]) {
      const box = (await b.boundingBox())!;
      expect(box.y).toBeGreaterThan(tb.y + tb.height - 1);
    }
  });

  test("no Markdown/Raw-HTML view tabs in the viewer", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("view-markdown")).toHaveCount(0);
    await expect(page.getByTestId("view-html")).toHaveCount(0);
  });
});
