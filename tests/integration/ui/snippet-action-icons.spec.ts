import { test, expect, supaInsert, supaGet } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test.
async function seedSnippet(uid: string): Promise<string> {
  const rows = (await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Action Icons Snippet",
      body_markdown: "Para one.\n\nPara two.",
      position: 1,
    },
  ])) as { id: string }[];
  return rows[0].id;
}

test.describe("Snippet quick-actions block (Edit / Refine / Archive / Share / Delete)", () => {
  let id: string;

  test.beforeEach(async ({ uid }) => {
    id = await seedSnippet(uid);
  });

  test("all five actions are icon-only buttons in one row below the title", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    const title = page.locator("h1", { hasText: "Action Icons Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    const edit = page.getByTestId("snippet-edit-button");
    const refine = page.getByTestId("snippet-refine");
    const archive = page.getByTestId("snippet-archive");
    const share = page.getByTestId("snippet-share");
    const del = page.getByTestId("snippet-delete");

    // Every action is present.
    for (const b of [edit, refine, archive, share, del]) {
      await expect(b).toBeVisible();
    }

    // Icon-only: no text labels leak through.
    await expect(archive).not.toContainText("Archive");
    await expect(share).not.toContainText("Share");
    await expect(del).not.toContainText("Delete");

    // The whole block sits in one row, below the title.
    const tb = await title.boundingBox();
    const boxes = await Promise.all(
      [edit, refine, archive, share, del].map((b) => b.boundingBox())
    );
    expect(tb).toBeTruthy();
    for (const box of boxes) {
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThan(tb!.y + tb!.height - 1); // below title
      expect(Math.abs(box!.y - boxes[0]!.y)).toBeLessThan(8); // same row as Edit
    }

    // The old bottom-of-page pill row is gone — each action exists exactly once.
    await expect(archive).toHaveCount(1);
    await expect(del).toHaveCount(1);
  });

  test("Share opens the share sheet for this snippet", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-share")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-share").click();
    await expect(page.getByTestId("share-sheet")).toBeVisible();
  });

  test("Delete asks for confirmation; Cancel keeps the snippet, Confirm deletes it", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-delete")).toBeVisible({ timeout: 20_000 });

    // Tapping Delete opens the confirmation dialog instead of deleting.
    await page.getByTestId("snippet-delete").click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible({ timeout: 5_000 });

    // Cancel: stay on the page, snippet untouched (still active).
    await page.getByTestId("confirm-dialog-cancel").click();
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/snippets/${id}$`));
    let rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("active");

    // Confirm: deletes (soft-delete → archival_status "deleted") and returns to the list.
    await page.getByTestId("snippet-delete").click();
    await page.getByTestId("confirm-dialog-confirm").click();
    await page.waitForURL("**/snippets");
    rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("deleted");
  });

  test("Archive archives the snippet and returns to the list", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-archive")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-archive").click();
    await page.waitForURL("**/snippets");

    const rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("archived");
  });
});
