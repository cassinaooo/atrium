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

  test("Listen + Refine are the primary actions; edit/share/archive/delete are an icon toolbar below the title", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
    const title = page.locator("h1", { hasText: "Action Icons Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    const listen = page.getByTestId("snippet-play");
    const refine = page.getByTestId("snippet-refine");
    const edit = page.getByTestId("snippet-edit-button");
    const archive = page.getByTestId("snippet-archive");
    const share = page.getByTestId("snippet-share");
    const del = page.getByTestId("snippet-delete");

    // Every action is present.
    for (const b of [listen, refine, edit, archive, share, del]) {
      await expect(b).toBeVisible();
    }

    // The secondary actions are icon-only — no text labels leak through.
    await expect(edit).not.toContainText("Edit");
    await expect(archive).not.toContainText("Archive");
    await expect(share).not.toContainText("Share");
    await expect(del).not.toContainText("Delete");

    // The primary actions carry their labels.
    await expect(listen).toContainText("Listen");
    await expect(refine).toContainText("Refine");

    // Everything sits below the title; the icon toolbar (edit/share/archive/delete)
    // is one row.
    const tb = (await title.boundingBox())!;
    const iconBoxes = await Promise.all([edit, share, archive, del].map((b) => b.boundingBox()));
    for (const box of iconBoxes) {
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThan(tb.y + tb.height - 1);
      expect(Math.abs(box!.y - iconBoxes[0]!.y)).toBeLessThan(8);
    }

    // Each action exists exactly once (no duplicate bottom pill row).
    await expect(archive).toHaveCount(1);
    await expect(del).toHaveCount(1);
  });

  test("Share opens the share sheet for this snippet", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
    await expect(page.getByTestId("snippet-share")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-share").click();
    await expect(page.getByTestId("share-sheet")).toBeVisible();
  });

  test("Delete asks for confirmation; Cancel keeps the snippet, Confirm deletes it", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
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
    await page.waitForURL((u) => new URL(u).pathname === "/app");
    rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("deleted");
  });

  test("Archive archives the snippet and returns to the list", async ({ page }) => {
    await page.goto(`/app/snippets/${id}`);
    await expect(page.getByTestId("snippet-archive")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-archive").click();
    await page.waitForURL((u) => new URL(u).pathname === "/app");

    const rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("archived");
  });
});
