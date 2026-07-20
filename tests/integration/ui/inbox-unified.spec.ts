// Inbox/Archive unification (owner spec): one CollectionRow + one SnippetView
// everywhere — only menus/actions differ per context. Covers the archived-
// passage fixes (To Collection replaces Refine, no Archive icon), the
// "· from {user}" attribution on Collection/Archive rows, and the /i/<short>
// recipient-only deep link.
import { test, expect, supaInsert, userIdFor } from "./_fixtures";

async function senderId(): Promise<string> {
  // A stable second account to be the sender (worker-isolated users all exist).
  return userIdFor("test-user-w15");
}

test.describe("Archived passage screen", () => {
  test.beforeEach(async ({ uid }) => {
    await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Archived Piece",
        body_markdown: "Some archived words.",
        position: 1,
        archival_status: "archived",
      },
    ]);
  });

  test("shows To Collection instead of Refine, and no Archive icon", async ({ page }) => {
    await page.goto("/app/archive");
    const card = page.locator('[data-testid="snippet-card"]', { hasText: "Archived Piece" });
    await expect(card).toBeVisible({ timeout: 10_000 });

    // The card menu says "To Collection" now (was "Restore").
    await card.getByTestId("card-menu-button").click();
    await expect(card.getByTestId("card-menu-archive")).toHaveText(/To Collection/);
    await page.keyboard.press("Escape");

    // Open the passage screen (archived rows have no play chip — tap the card).
    await card.getByTestId("snippet-card-link").click();
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 10_000 });

    await expect(page.getByTestId("snippet-to-collection")).toBeVisible();
    await expect(page.getByTestId("snippet-refine")).toHaveCount(0);
    await expect(page.getByTestId("snippet-archive")).toHaveCount(0); // the no-op bug
    // Edit/Share/Download/Delete remain.
    await expect(page.getByTestId("snippet-share")).toBeVisible();
    await expect(page.getByTestId("snippet-delete")).toBeVisible();
  });

  test("To Collection restores the passage to the top of the Collection", async ({ page, uid }) => {
    await supaInsert("snippets", [
      { user_id: uid, title: "Already Active", body_markdown: "x", position: 1 },
    ]);
    await page.goto("/app/archive");
    const card = page.locator('[data-testid="snippet-card"]', { hasText: "Archived Piece" });
    await card.getByTestId("snippet-card-link").click();
    await expect(page.getByTestId("snippet-to-collection")).toBeVisible({ timeout: 10_000 });

    const done = page.waitForResponse(
      (r) => r.url().includes("/app/api/snippets/") && r.request().method() === "PATCH" && r.ok()
    );
    await page.getByTestId("snippet-to-collection").click();
    await done;
    // The screen re-renders as a normal Collection passage.
    await expect(page.getByTestId("snippet-refine")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("snippet-archive")).toBeVisible();

    await page.goto("/app");
    const first = page.locator('[data-testid="snippet-card"]').first();
    await expect(first).toContainText("Archived Piece", { timeout: 10_000 });
  });
});

test.describe("Shared-by attribution outside the Inbox", () => {
  test("a saved shared passage keeps '· from {user}' after the listening time", async ({ page, uid }) => {
    const sid = await senderId();
    await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Kept Gift",
        body_markdown: "words from a friend, saved to my collection.",
        position: 1,
        shared_by_user_id: sid,
        shared_by_name: "Wanda Worker",
      },
    ]);
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]', { hasText: "Kept Gift" });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card.getByText(/min listen · from Wanda/)).toBeVisible();
  });
});

test.describe("/i/<short> deep link", () => {
  test("the recipient lands on the shared passage; others get 'Passage not found'", async ({
    page,
    uid,
  }) => {
    const sid = await senderId();
    const short = `il${Date.now().toString(36)}`;
    // A materialized inbox row + its share, addressed to THIS worker's user.
    const [row] = await supaInsert<{ id: string }>("snippets", [
      {
        user_id: uid,
        title: "Linked Gift",
        body_markdown: "opened via short link.",
        position: 1,
        archival_status: "inbox",
        shared_by_user_id: sid,
        shared_by_name: "Wanda Worker",
      },
    ]);
    await supaInsert("shares", [
      {
        sender_user_id: sid,
        sender_name: "Wanda Worker",
        recipient_email: "test@test.com",
        recipient_user_id: uid,
        item_type: "snippet",
        payload: { title: "Linked Gift", body_markdown: "opened via short link.", speech_text: null, raw_html: null, source_url: null },
        status: "received",
        short_id: short,
        inbox_snippet_id: row.id,
      },
    ]);

    // Recipient: the link opens the passage reading view (inbox variant).
    await page.goto(`/app/i/${short}`);
    await expect(page).toHaveURL(new RegExp(`/app/passages/${row.id}`), { timeout: 10_000 });
    await expect(page.getByTestId("snippet-save")).toBeVisible({ timeout: 10_000 });

    // Unknown short id: "Passage not found" dialog, OK goes home.
    await page.goto("/app/i/zzzzzz9");
    await expect(page.getByTestId("share-link-not-found")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("share-link-not-found-ok").click();
    await expect(page).toHaveURL(/\/app\/?$/, { timeout: 10_000 });
  });

  test("another user's link shows 'Passage not found' (existence not leaked)", async ({ page, uid }) => {
    void uid; // clean slate; the share below belongs to a DIFFERENT user
    const sid = await senderId();
    const other = await userIdFor("test-user-w14");
    const short = `nx${Date.now().toString(36)}`;
    await supaInsert("shares", [
      {
        sender_user_id: sid,
        sender_name: "Wanda Worker",
        recipient_email: "w14@test.com",
        recipient_user_id: other,
        item_type: "snippet",
        payload: { title: "Not Yours", body_markdown: "private.", speech_text: null, raw_html: null, source_url: null },
        status: "received",
        short_id: short,
      },
    ]);

    await page.goto(`/app/i/${short}`);
    await expect(page.getByTestId("share-link-not-found")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Not Yours")).toHaveCount(0);
  });
});
