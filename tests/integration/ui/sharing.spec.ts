import { test, expect, type Locator } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so the test process can reach the local Supabase REST API
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

function supaHeaders() {
  return { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };
}
async function supaGet(table: string, qs: string) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: supaHeaders() });
  return r.json();
}
async function supaDelete(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers: supaHeaders() });
}
async function supaInsert(table: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...supaHeaders(), Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}

async function testUserId(): Promise<string> {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) throw new Error("test-user not found in DB");
  return users[0].id;
}

async function senderId(): Promise<string> {
  await supaInsert("users", [
    { google_id: "sender-alice", email: "alice@example.com", name: "Alice Smith" },
  ]).catch(() => {});
  const rows = await supaGet("users", "google_id=eq.sender-alice&select=id");
  return rows[0].id;
}

// Open the share sheet via the card's 3-dots overflow menu (long-press-to-share
// was replaced by this menu to fix the iOS gesture conflict).
async function openShareMenu(card: Locator) {
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-share").click();
}

// Open a card's 3-dots menu and click one of its items. The Shared tab moved
// accept/reject off swipe and into this menu (parity with the other cards).
async function cardMenu(card: Locator, itemTestId: string) {
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId(itemTestId).click();
}

test.describe.configure({ mode: "serial" });

test.describe("Sharing — send flow (3-dots menu)", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await testUserId();
    await senderId(); // ensures the recipient account (alice@example.com) exists
  });

  test.beforeEach(async () => {
    // A snippet the test user owns and can share.
    await supaDelete("snippets", `user_id=eq.${uid}`);
    await supaInsert("snippets", [
      { user_id: uid, title: "Shareable Snippet", body_markdown: "share me", position: 1 },
    ]);
    // Clear shares the test user sent, so assertions are clean.
    await supaDelete("shares", `sender_user_id=eq.${uid}`);
  });

  test("menu → Share → confirm shows the recipient name → share creates a row", async ({ page }) => {
    await page.goto("/snippets");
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
      (r) => r.url().endsWith("/api/shares") && r.request().method() === "POST" && r.ok(),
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
    await page.goto("/snippets");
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
  let uid: string;
  let sid: string;

  test.beforeAll(async () => {
    uid = await testUserId();
    sid = await senderId();
  });

  test.beforeEach(async () => {
    await supaDelete("shares", `recipient_user_id=eq.${uid}`);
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

  test("received cards show 'Shared by' first name", async ({ page }) => {
    await page.goto("/shared");
    const cards = page.locator('[data-testid="shared-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    await expect(cards).toHaveCount(2);
    // Attribution shows only the first token of the name.
    await expect(page.locator('[data-testid="shared-by"]').first()).toHaveText("Shared by Alice");
  });

  test("a snippet share can be played in-tab (enqueues to the mini-player)", async ({ page }) => {
    await page.goto("/shared");
    const snippetCard = page.locator('[data-testid="shared-card"]', { hasText: "Gift Snippet" });
    await expect(snippetCard).toBeVisible({ timeout: 10_000 });

    // Link shares have no play button; snippet shares do.
    const linkCard = page.locator('[data-testid="shared-card"]', { hasText: "Gift Link" });
    await expect(linkCard.locator('[data-testid="shared-play"]')).toHaveCount(0);

    await snippetCard.locator('[data-testid="shared-play"]').click();
    await expect(page.locator('[data-testid="mini-player"]')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-testid="mini-status"]')).toContainText("Gift Snippet");
  });

  test("received cards use the shared UX-sweep chrome (no type badge, thumbnail + ⋯ menu)", async ({ page }) => {
    await page.goto("/shared");
    const card = page.locator('[data-testid="shared-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    // No type-tag badges anywhere on the Shared tab (parity with the other lists).
    for (const badge of ["Link", "Snippet"]) {
      await expect(page.getByText(badge, { exact: true })).toHaveCount(0);
    }
    // Same card building blocks as Links/Snippets: a thumbnail and the 3-dots menu.
    await expect(card.getByTestId("card-thumbnail")).toBeVisible();
    await expect(card.getByTestId("card-menu-button")).toBeVisible();
  });

  test("the ⋯ menu → Remove rejects (removes from my account)", async ({ page }) => {
    await page.goto("/shared");
    const cards = page.locator('[data-testid="shared-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    const before = await cards.count();

    const done = page.waitForResponse(
      (r) => r.url().includes("/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(cards.first(), "card-menu-reject");
    await done;
    await expect(cards).toHaveCount(before - 1, { timeout: 3_000 });
  });

  test("the ⋯ menu → Move to Snippets accepts and moves it into the native tab", async ({ page }) => {
    // Start from a clean snippets list so we can detect the materialized copy.
    await supaDelete("snippets", `user_id=eq.${uid}`);

    await page.goto("/shared");
    const cards = page.locator('[data-testid="shared-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // Accept the snippet share (find the card containing the snippet title).
    const snippetCard = page.locator('[data-testid="shared-card"]', { hasText: "Gift Snippet" });
    const done = page.waitForResponse(
      (r) => r.url().includes("/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await cardMenu(snippetCard, "card-menu-accept");
    await done;

    // It now appears in the user's Snippets tab.
    await page.goto("/snippets");
    await expect(
      page.locator('[data-testid="snippet-card"]', { hasText: "Gift Snippet" })
    ).toBeVisible({ timeout: 10_000 });
  });
});

test.describe("Sharing — recent recipients + skip-confirm (PR5)", () => {
  let uid: string;
  let aliceId: string;

  test.beforeAll(async () => {
    uid = await testUserId();
    aliceId = await senderId(); // alice@example.com, name "Alice Smith"
  });

  test.beforeEach(async () => {
    await supaDelete("snippets", `user_id=eq.${uid}`);
    await supaInsert("snippets", [
      { user_id: uid, title: "Recents Snippet", body_markdown: "share me", position: 1 },
    ]);
    // One past share test-user -> alice, so alice is a recent recipient.
    await supaDelete("shares", `sender_user_id=eq.${uid}`);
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

  test("the share sheet shows recent recipients; tapping one shares directly (skips confirm)", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await openShareMenu(card);
    await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible({ timeout: 4_000 });

    // The recent-recipients row shows Alice (looked up via /api/shares/recipients).
    const recent = page.locator('[data-testid="recent-recipient"]', { hasText: "Alice" });
    await expect(recent).toBeVisible({ timeout: 20_000 });

    // Tapping it sends immediately — straight to "done", no confirm step.
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/api/shares") && r.request().method() === "POST" && r.ok(),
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
    await page.goto("/snippets");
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
