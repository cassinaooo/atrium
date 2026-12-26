import { test, expect, supaInsert, supaGet, userIdFor } from "./_fixtures";
import type { Locator } from "@playwright/test";
import { COPY_LINK_ORIGIN } from "../../../src/lib/copy-link";

// This file also covers the Inbox/Archive unification (folded from
// inbox-unified.spec.ts): one CollectionRow + one SnippetView everywhere, the
// archived-passage "To Collection" action, "· from {user}" attribution on
// Collection/Archive rows, and the /i/<short> recipient-only deep link.

// Per-worker isolation (see _fixtures.ts): the `uid` fixture gives each test its own
// SENDER user with a clean slate — its sent + received shares, snippets and items are
// wiped before/after. "Alice" is a shared RECIPIENT account every worker can send to;
// all assertions are scoped to the worker's own uid (as sender or recipient), so
// workers never collide. getReceivedShares matches by recipient_user_id (not email),
// so a worker's own uid is what surfaces a received share, regardless of email.
let _aliceId: Promise<string> | undefined;
function aliceUserId(): Promise<string> {
  return (_aliceId ??= (async () => {
    await supaInsert("users", [
      { google_id: "sender-alice", email: "alice@example.com", name: "Alice Smith" },
    ]).catch(() => {});
    const rows = await supaGet<{ id: string }>("users", "google_id=eq.sender-alice&select=id");
    return rows[0].id;
  })());
}

// Open the share sheet via the card's 3-dots overflow menu (long-press-to-share
// was replaced by this menu to fix the iOS gesture conflict).
async function openShareMenu(card: Locator) {
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-share").click();
}

// Inbox cards expose accept ("To collection") + dismiss (✕) as INLINE buttons
// (the Atrium redesign), not a 3-dots menu — so a card action is a direct click.
async function cardMenu(card: Locator, itemTestId: string) {
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId(itemTestId).click();
}

test.describe("Sharing — send flow (3-dots menu)", () => {
  test.beforeEach(async ({ uid }) => {
    await aliceUserId(); // ensures the recipient account (alice@example.com) exists
    // A snippet the worker user owns and can share.
    await supaInsert("snippets", [
      { user_id: uid, title: "Shareable Snippet", body_markdown: "share me", position: 1 },
    ]);
  });

  test("menu → Share → confirm shows the recipient name → share creates a row", async ({ page, uid }) => {
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    await openShareMenu(card);
    await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible({ timeout: 4_000 });

    await page.fill('[data-testid="share-email-input"]', "alice@example.com");
    await page.click('[data-testid="share-continue"]');

    await expect(page.locator('[data-testid="share-confirm-name"]')).toContainText("Alice Smith", {
      timeout: 20_000, // first hit compiles /api/shares/recipient
    });

    const created = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/shares") && r.request().method() === "POST" && r.ok(),
      { timeout: 10_000 }
    );
    await page.click('[data-testid="share-submit"]');
    await created;
    await expect(page.locator('[data-testid="share-done"]')).toBeVisible({ timeout: 5_000 });

    const shares = await supaGet(
      "shares",
      `sender_user_id=eq.${uid}&recipient_email=eq.alice@example.com&select=status,item_type`
    );
    expect(shares.length).toBe(1);
    expect(shares[0].status).toBe("received");
    expect(shares[0].item_type).toBe("snippet");
  });

  test("menu → Share → unknown email shows the pending message (no error)", async ({ page }) => {
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    await openShareMenu(card);
    await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible({ timeout: 4_000 });

    await page.fill('[data-testid="share-email-input"]', "nobody@nowhere.test");
    await page.click('[data-testid="share-continue"]');

    await expect(page.locator('[data-testid="share-pending-msg"]')).toContainText(
      "hasn't joined yet",
      { timeout: 20_000 } // first hit compiles /api/shares/recipient
    );
  });
});

test.describe("Shared with me — tab + accept/reject routing", () => {
  test.beforeEach(async ({ uid }) => {
    const sid = await aliceUserId();
    await supaInsert("shares", [
      {
        sender_user_id: sid,
        sender_name: "Alice Smith",
        recipient_email: "test@test.com",
        recipient_user_id: uid,
        item_type: "snippet",
        payload: { title: "Gift Snippet", body_markdown: "enjoy", speech_text: null, raw_html: null, source_url: null },
        status: "received",
      },
      {
        sender_user_id: sid,
        sender_name: "Alice Smith",
        recipient_email: "test@test.com",
        recipient_user_id: uid,
        item_type: "link",
        payload: { title: "Gift Link", url: "https://example.com/gift", cover_url: null, excerpt: "a link", content_html: null },
        status: "received",
      },
    ]);
  });

  test("received cards show the 'from {first name}' attribution", async ({ page }) => {
    await page.goto("/app/inbox");
    const cards = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    await expect(cards).toHaveCount(2);
    // Attribution shows only the first token of the name, in the card meta line
    // — INSTEAD of the listening time / host on the Inbox.
    await expect(cards.first().getByText("from Alice", { exact: true })).toBeVisible();
    await expect(cards.first().getByText(/min listen/)).toHaveCount(0);
  });

  test("tapping an inbox passage opens the reading view with Save/Dismiss actions", async ({ page }) => {
    await page.goto("/app/inbox");
    const snippetCard = page.locator('[data-testid="snippet-card"]', { hasText: "Gift Snippet" });
    await expect(snippetCard).toBeVisible({ timeout: 10_000 });

    await snippetCard.getByTestId("snippet-card-link").click();
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 10_000 });
    // Inbox variant: Save replaces Refine; the trash icon is Dismiss; no
    // Share/Edit/Download/Archive on a copy that isn't saved yet.
    await expect(page.getByTestId("snippet-save")).toBeVisible();
    await expect(page.getByTestId("snippet-refine")).toHaveCount(0);
    await expect(page.getByTestId("snippet-share")).toHaveCount(0);
    await expect(page.getByTestId("snippet-edit-button")).toHaveCount(0);
    await expect(page.getByTestId("snippet-download")).toHaveCount(0);
    await expect(page.getByTestId("snippet-archive")).toHaveCount(0);
    await expect(page.getByTestId("snippet-delete")).toHaveAttribute("aria-label", "Dismiss passage");
    // The sender attribution rides on the reading view's meta line too.
    await expect(page.getByTestId("passage-shared-by")).toHaveText("from Alice");
  });

  test("received cards use the Atrium Inbox chrome (no type badge, inline accept + dismiss)", async ({ page }) => {
    await page.goto("/app/inbox");
    const card = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    // No type-tag badges anywhere on the Inbox (parity with the other lists).
    for (const badge of ["Link", "Snippet"]) {
      await expect(page.getByText(badge, { exact: true })).toHaveCount(0);
    }
    // Inbox actions live in the standard ⋯ card menu: Save + Dismiss only.
    await card.getByTestId("card-menu-button").click();
    await expect(card.getByTestId("card-menu-accept")).toHaveText(/Save/);
    await expect(card.getByTestId("card-menu-reject")).toHaveText(/Dismiss/);
    await expect(card.getByTestId("card-menu-share")).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  test("the ⋯ menu → Remove asks for confirmation; Cancel keeps the share", async ({ page }) => {
    await page.goto("/app/inbox");
    const cards = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    const before = await cards.count();

    // Reject discards a one-time shared copy (not recoverable by the recipient),
    // so it is confirmation-gated like a delete.
    await cardMenu(cards.first(), "card-menu-reject");
    await expect(page.getByTestId("confirm-dialog")).toBeVisible({ timeout: 5_000 });

    await page.getByTestId("confirm-dialog-cancel").click();
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(cards).toHaveCount(before);
  });

  test("the ⋯ menu → Remove → Confirm rejects (removes from my account)", async ({ page }) => {
    await page.goto("/app/inbox");
    const cards = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    const before = await cards.count();

    const done = page.waitForResponse(
      (r) => r.url().includes("/app/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(cards.first(), "card-menu-reject");
    await page.getByTestId("confirm-dialog-confirm").click();
    await done;
    await expect(cards).toHaveCount(before - 1, { timeout: 3_000 });
  });

  test("the ⋯ menu → Move to Snippets accepts and moves it into the native tab", async ({ page }) => {
    // The fixture already starts this worker with an empty snippets list, so the
    // materialized copy is unambiguous.
    await page.goto("/app/inbox");
    const cards = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // Accept the snippet share (find the card containing the snippet title).
    const snippetCard = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]', { hasText: "Gift Snippet" });
    const done = page.waitForResponse(
      (r) => r.url().includes("/app/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(snippetCard, "card-menu-accept");
    await done;

    // It now appears in the user's Snippets tab.
    await page.goto("/app");
    await expect(
      page.locator('[data-testid="snippet-card"]', { hasText: "Gift Snippet" })
    ).toBeVisible({ timeout: 10_000 });
  });
});

test.describe("Sharing — recent recipients + skip-confirm (PR5)", () => {
  test.beforeEach(async ({ uid }) => {
    const aliceId = await aliceUserId(); // alice@example.com, name "Alice Smith"
    await supaInsert("snippets", [
      { user_id: uid, title: "Recents Snippet", body_markdown: "share me", position: 1 },
    ]);
    // One past share worker-user -> alice, so alice is a recent recipient.
    await supaInsert("shares", [
      {
        sender_user_id: uid,
        sender_name: "Test",
        recipient_email: "alice@example.com",
        recipient_user_id: aliceId,
        item_type: "snippet",
        payload: { title: "Past", body_markdown: "x", speech_text: null, raw_html: null, source_url: null },
        status: "accepted",
      },
    ]);
  });

  test("the share sheet shows recent recipients; tapping one shares directly (skips confirm)", async ({ page, uid }) => {
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await openShareMenu(card);
    await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible({ timeout: 4_000 });

    // The recent-recipients row shows Alice (looked up via /api/shares/recipients).
    const recent = page.locator('[data-testid="recent-recipient"]', { hasText: "Alice" });
    await expect(recent).toBeVisible({ timeout: 20_000 });

    // Tapping it sends immediately — straight to "done", no confirm step.
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/shares") && r.request().method() === "POST" && r.ok(),
      { timeout: 10_000 }
    );
    await recent.click();
    await created;
    await expect(page.locator('[data-testid="share-done"]')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-testid="share-confirm"]')).toHaveCount(0);

    // Two shares to alice now exist (the seeded one + this one).
    const shares = await supaGet(
      "shares",
      `sender_user_id=eq.${uid}&recipient_email=eq.alice@example.com&select=id`
    );
    expect(shares.length).toBe(2);
  });

  test("the confirm step shows the recipient's avatar", async ({ page }) => {
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await openShareMenu(card);

    await page.fill('[data-testid="share-email-input"]', "alice@example.com");
    await page.click('[data-testid="share-continue"]');
    const confirm = page.locator('[data-testid="share-confirm"]');
    await expect(confirm).toBeVisible({ timeout: 20_000 });
    // The avatar (initial fallback — alice has no photo) sits next to the name.
    await expect(confirm.getByText("A", { exact: true })).toBeVisible();
    await expect(page.locator('[data-testid="share-confirm-name"]')).toContainText("Alice");
  });
});

test.describe("Sharing — self-share + accept dedupe + refined propagation", () => {
  test("share to yourself; accept is a no-op while the original exists; accept after deletion materializes the refined copy", async ({ page, uid }) => {
    // The worker user's own email (test-user-w<N>@test.com, see seed.sql).
    const [me] = await supaGet<{ email: string }>("users", `id=eq.${uid}&select=email`);

    // A snippet WITH an active refinement — both should ride the share.
    await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Self Share",
        body_markdown: "self share body",
        refined_markdown: "Title: Self Share\n\nself share body",
        refine_prompt_version: "v3",
        position: 1,
      },
    ]);

    // Send it to YOURSELF through the real share sheet — no guard blocks it.
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });
    await openShareMenu(card);
    await page.fill('[data-testid="share-email-input"]', me.email);
    await page.click('[data-testid="share-continue"]');
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/shares") && r.request().method() === "POST" && r.ok(),
      { timeout: 20_000 }
    );
    await page.click('[data-testid="share-submit"]');
    await created;

    // The payload carries the refinement verbatim.
    const [share] = await supaGet<{ id: string; payload: { refined_markdown: string | null } }>(
      "shares",
      `sender_user_id=eq.${uid}&recipient_user_id=eq.${uid}&select=id,payload`
    );
    expect(share.payload.refined_markdown).toBe("Title: Self Share\n\nself share body");

    // It lands in your OWN "Shared with me" tab.
    await page.goto("/app/inbox");
    const sharedCard = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]', { hasText: "Self Share" });
    await expect(sharedCard).toBeVisible({ timeout: 10_000 });

    // Accept while the original is still in the list -> NO duplicate.
    const accepted = page.waitForResponse(
      (r) => r.url().includes("/app/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(sharedCard, "card-menu-accept");
    await accepted;
    const afterDedupe = await supaGet<{ id: string }>(
      "snippets",
      `user_id=eq.${uid}&archival_status=eq.active&select=id`
    );
    expect(afterDedupe.length).toBe(1); // still just the original

    // Second self-share (seeded directly — the send flow is covered above),
    // then DELETE the original: accepting must now materialize the copy,
    // refinement included.
    await supaInsert("shares", [
      {
        sender_user_id: uid,
        sender_name: "Me",
        recipient_email: me.email,
        recipient_user_id: uid,
        item_type: "snippet",
        payload: {
          title: "Self Share",
          body_markdown: "self share body",
          speech_text: null,
          refined_markdown: "Title: Self Share\n\nself share body",
          refine_prompt_version: "v3",
          raw_html: null,
          source_url: null,
        },
        status: "received",
      },
    ]);
    const [orig] = afterDedupe;
    await page.request.delete(`/app/api/snippets/${orig.id}`);

    await page.goto("/app/inbox");
    const second = page.locator('[data-testid="snippet-card"], [data-testid="item-card"]', { hasText: "Self Share" });
    await expect(second).toBeVisible({ timeout: 10_000 });
    const accepted2 = page.waitForResponse(
      (r) => r.url().includes("/app/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(second, "card-menu-accept");
    await accepted2;

    const materialized = await supaGet<{ refined_markdown: string | null; refine_prompt_version: string | null }>(
      "snippets",
      `user_id=eq.${uid}&archival_status=eq.active&select=refined_markdown,refine_prompt_version`
    );
    expect(materialized.length).toBe(1);
    expect(materialized[0].refined_markdown).toBe("Title: Self Share\n\nself share body");
    expect(materialized[0].refine_prompt_version).toBe("v3");
  });
});

// ─── Inbox/Archive unification (folded from inbox-unified.spec.ts) ─────────────
// A stable second account to be the SENDER (worker-isolated users all exist).
async function senderId(): Promise<string> {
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
  test("the recipient lands on the shared passage; others get 'Passage not found'", async ({ page, uid }) => {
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

// ─── Copy link (claimable link shares + sharer referrer) ──────────────────────
// Copy link puts a SHORT apex link (atrm.app/i/<short>) on the clipboard,
// carrying the sharer's referral code so driven signups attribute to them.
// The link is a claimable TEMPLATE: any signed-in opener gets their own copy.
test.describe("Copy link — sheet action + clipboard payload", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("copies the short attribution link and creates one reusable template", async ({ page, uid }) => {
    await supaInsert("snippets", [
      { user_id: uid, title: "Copyable Passage", body_markdown: "copy me", position: 1 },
    ]);
    await page.goto("/app");
    const card = page.locator('[data-testid="snippet-card"]', { hasText: "Copyable Passage" });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await card.getByTestId("card-menu-button").click();
    await card.getByTestId("card-menu-share").click();
    await expect(page.getByTestId("share-sheet")).toBeVisible({ timeout: 4_000 });

    // Copy → the button itself flips to the "Copied" ✓ state (no extra copy
    // line — owner ruling) + a short apex link with attribution params.
    await page.getByTestId("share-copy-link").click();
    await expect(page.getByTestId("share-copy-link")).toHaveText(/Copied/, { timeout: 10_000 });
    await expect(page.getByTestId("share-copy-link")).toHaveAttribute("data-copied", "true");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const escapedOrigin = COPY_LINK_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(copied).toMatch(
      new RegExp(`^${escapedOrigin}/i/[\\w-]{7}\\?utm_source=share&utm_medium=copy_link&ref=[a-z0-9]{8}$`)
    );

    // One template share row: sender = me, addressed to nobody, status 'link'.
    const templates = await supaGet<{ id: string; short_id: string; recipient_email: string | null; source_row_id: string }>(
      "shares",
      `sender_user_id=eq.${uid}&status=eq.link&select=id,short_id,recipient_email,source_row_id`
    );
    expect(templates).toHaveLength(1);
    expect(templates[0].recipient_email).toBeNull();
    expect(copied).toContain(`/i/${templates[0].short_id}`);

    // The sharer now owns a referral code, and it's the one in the link.
    const codes = await supaGet<{ code: string }>("referral_codes", `user_id=eq.${uid}&select=code`);
    expect(codes).toHaveLength(1);
    expect(copied.endsWith(`&ref=${codes[0].code}`)).toBe(true);

    // Copying again reuses the SAME template (idempotent — no row churn).
    await page.getByTestId("share-copy-link").click();
    await expect(page.getByTestId("share-copy-link")).toHaveText(/Copied/, { timeout: 10_000 });
    const again = await page.evaluate(() => navigator.clipboard.readText());
    expect(again).toBe(copied);
    const templates2 = await supaGet("shares", `sender_user_id=eq.${uid}&status=eq.link&select=id`);
    expect(templates2).toHaveLength(1);
  });
});

test.describe("Copy link — claim on open", () => {
  test("a signed-in non-sender claims a copy; re-opening is idempotent", async ({ page, uid }) => {
    const sid = await senderId();
    const short = `cl${Date.now().toString(36)}`;
    const [tpl] = await supaInsert<{ id: string }>("shares", [
      {
        sender_user_id: sid,
        sender_name: "Wanda Worker",
        recipient_email: null,
        recipient_user_id: null,
        item_type: "snippet",
        payload: { title: "Claimable Gift", body_markdown: "claim me via copy link.", speech_text: null, raw_html: null, source_url: null },
        status: "link",
        short_id: short,
      },
    ]);

    // Opening the link materializes MY copy and lands on the INBOX with the
    // reading view opening as the overlay (URL becomes /passages/<id> via
    // pushState) — so Back structurally returns to the Inbox.
    await page.goto(`/app/i/${short}`);
    await expect(page).toHaveURL(/\/app\/passages\//, { timeout: 10_000 });
    await expect(page.getByText("claim me via copy link.")).toBeVisible({ timeout: 10_000 });

    // Back = close the overlay onto the Inbox (owner ruling) — never login.
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/inbox$/, { timeout: 10_000 });
    await expect(
      page.locator('[data-testid="snippet-card"]', { hasText: "Claimable Gift" })
    ).toBeVisible({ timeout: 10_000 });

    // Claim row: a child share addressed to me, tracking the template.
    const claims = await supaGet<{ id: string; status: string; inbox_snippet_id: string | null }>(
      "shares",
      `link_share_id=eq.${tpl.id}&recipient_user_id=eq.${uid}&select=id,status,inbox_snippet_id`
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].status).toBe("received");

    // The materialized row is a real inbox snippet of mine, sender-attributed.
    const rows = await supaGet<{ archival_status: string; shared_by_name: string }>(
      "snippets",
      `id=eq.${claims[0].inbox_snippet_id}&user_id=eq.${uid}&select=archival_status,shared_by_name`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].archival_status).toBe("inbox");
    expect(rows[0].shared_by_name).toBe("Wanda Worker");

    // Re-opening resolves to the SAME copy — no duplicate claim.
    await page.goto(`/app/i/${short}`);
    await expect(page).toHaveURL(/\/app\/passages\//, { timeout: 10_000 });
    const claims2 = await supaGet("shares", `link_share_id=eq.${tpl.id}&recipient_user_id=eq.${uid}&select=id`);
    expect(claims2).toHaveLength(1);
  });

  test("the sender's own link claims an inbox copy too (self-share; save dedupes)", async ({ page, uid }) => {
    const short = `sl${Date.now().toString(36)}`;
    const [snip] = await supaInsert<{ id: string }>("snippets", [
      { user_id: uid, title: "My Own Passage", body_markdown: "mine already.", position: 1 },
    ]);
    const [tpl] = await supaInsert<{ id: string }>("shares", [
      {
        sender_user_id: uid,
        sender_name: "Me",
        recipient_email: null,
        recipient_user_id: null,
        item_type: "snippet",
        payload: { title: "My Own Passage", body_markdown: "mine already.", speech_text: null, raw_html: null, source_url: null },
        status: "link",
        short_id: short,
        source_row_id: snip.id,
      },
    ]);

    // Owner ruling: a self-share behaves like any claim — the copy lands in
    // MY inbox (dedupe-on-save makes saving it a no-op), NOT a special-case
    // jump to the source row. Back closes the overlay onto the Inbox.
    await page.goto(`/app/i/${short}`);
    await expect(page).toHaveURL(/\/app\/passages\//, { timeout: 10_000 });
    expect(page.url()).not.toContain(snip.id);
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/inbox$/, { timeout: 10_000 });

    const claims = await supaGet<{ id: string; inbox_snippet_id: string | null }>(
      "shares",
      `link_share_id=eq.${tpl.id}&recipient_user_id=eq.${uid}&select=id,inbox_snippet_id`
    );
    expect(claims).toHaveLength(1);
    const rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${claims[0].inbox_snippet_id}&user_id=eq.${uid}&select=archival_status`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].archival_status).toBe("inbox");

    // Idempotent for the sender as well.
    await page.goto(`/app/i/${short}`);
    await expect(page).toHaveURL(/\/app\/passages\//, { timeout: 10_000 });
    const claims2 = await supaGet("shares", `link_share_id=eq.${tpl.id}&recipient_user_id=eq.${uid}&select=id`);
    expect(claims2).toHaveLength(1);
  });
});
