import { test, expect, type Page, type Locator } from "@playwright/test";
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

// A still long-press: press, hold past the 500ms threshold without moving, release.
async function longPress(page: Page, card: Locator) {
  const box = await card.boundingBox();
  if (!box) throw new Error("no bounding box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
}

async function swipe(page: Page, card: Locator, dir: "left" | "right") {
  const box = await card.boundingBox();
  if (!box) throw new Error("no bounding box");
  const y = box.y + box.height / 2;
  const x0 = dir === "left" ? box.x + box.width * 0.75 : box.x + box.width * 0.25;
  const x1 = dir === "left" ? box.x + box.width * 0.05 : box.x + box.width * 0.95;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 12, y);
  await page.mouse.up();
}

test.describe.configure({ mode: "serial" });

test.describe("Sharing — long-press send flow", () => {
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

  test("long-press → confirm shows the recipient name → share creates a row", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    await longPress(page, card);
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

  test("long-press → unknown email shows the pending message (no error)", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.locator('[data-testid="snippet-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    await longPress(page, card);
    await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible({ timeout: 4_000 });

    await page.fill('[data-testid="share-email-input"]', "nobody@nowhere.test");
    await page.click('[data-testid="share-continue"]');

    await expect(page.locator('[data-testid="share-pending-msg"]')).toContainText(
      "hasn't joined yet",
      { timeout: 20_000 } // first hit compiles /api/shares/recipient
    );
  });
});

test.describe("Shared with me — tab + swipe routing", () => {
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
    await expect(page.locator('[data-testid="mini-title"]')).toHaveText("Gift Snippet");
  });

  test("swipe right rejects (removes from my account)", async ({ page }) => {
    await page.goto("/shared");
    const cards = page.locator('[data-testid="shared-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    const before = await cards.count();

    const done = page.waitForResponse(
      (r) => r.url().includes("/api/shares/") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await swipe(page, cards.first(), "right");
    await done;
    await expect(cards).toHaveCount(before - 1, { timeout: 3_000 });
  });

  test("swipe left accepts and moves it into the native tab", async ({ page }) => {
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
    await swipe(page, snippetCard, "left");
    await done;

    // It now appears in the user's Snippets tab.
    await page.goto("/snippets");
    await expect(
      page.locator('[data-testid="snippet-card"]', { hasText: "Gift Snippet" })
    ).toBeVisible({ timeout: 10_000 });
  });
});
