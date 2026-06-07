import { test, expect, type Page } from "@playwright/test";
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

// Supabase REST API helpers (no realtime / WebSocket needed)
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

async function reseedItems() {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) throw new Error("test-user not found in DB");
  const userId = users[0].id;

  await supaDelete("items", `user_id=eq.${userId}`);
  await supaInsert("items", [
    { user_id: userId, type: "link", title: "Swipe Test Item A", url: "https://example.com/a", position: 1, is_read: false },
    { user_id: userId, type: "link", title: "Swipe Test Item B", url: "https://example.com/b", position: 2, is_read: false },
    { user_id: userId, type: "link", title: "Swipe Test Item C", url: "https://example.com/c", position: 3, is_read: false },
  ]);
}

// Simulate a horizontal pointer drag across a card.
// @use-gesture/react listens on pointer events so page.mouse works in mobile-viewport mode.
async function swipeCard(page: Page, direction: "left" | "right") {
  const card = page.locator('[data-testid="item-card"]').first();
  await expect(card).toBeVisible({ timeout: 8_000 });
  const box = await card.boundingBox();
  if (!box) throw new Error("Could not get bounding box for card");

  const y = box.y + box.height / 2;
  const startX = direction === "left"
    ? box.x + box.width * 0.75
    : box.x + box.width * 0.25;
  const endX = direction === "left"
    ? box.x + box.width * 0.05
    : box.x + box.width * 0.95;

  await page.mouse.move(startX, y);
  await page.mouse.down();
  const steps = 15;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(startX + ((endX - startX) * i) / steps, y);
  }
  await page.mouse.up();
}

// Run sequentially — tests share DB state and consume one item each
test.describe.configure({ mode: "serial" });

test.describe("Swipe actions", () => {
  test.beforeAll(async () => {
    await reseedItems();
  });

  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    // Wait for items to appear — server sync completes after IndexedDB load
    await expect(page.locator('[data-testid="item-card"]').first()).toBeVisible({
      timeout: 10_000,
    });
  });

  test("tapping a link card opens its URL in a new tab", async ({ page }) => {
    const card = page.locator('[data-testid="item-card"]').first();
    await expect(card).toBeVisible({ timeout: 8_000 });
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      card.click(), // tap anywhere on the card (not just the title)
    ]);
    expect(popup.url()).toContain("example.com");
    await popup.close();
  });

  test("swipe left removes the item (delete)", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initialCount = await cards.count();
    expect(initialCount).toBeGreaterThan(0);

    await swipeCard(page, "left");

    await expect(cards).toHaveCount(initialCount - 1, { timeout: 3_000 });

    // Removing the card isn't enough — distinguish delete from archive at the DB
    // level: swipe-left soft-deletes (archival_status -> 'deleted').
    const [user] = await supaGet("users", "google_id=eq.test-user&select=id");
    const deleted = await supaGet("items", `user_id=eq.${user.id}&archival_status=eq.deleted&select=id`);
    expect(deleted.length).toBe(1);
  });

  test("swipe right removes the item (archive)", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initialCount = await cards.count();
    expect(initialCount).toBeGreaterThan(0);

    await swipeCard(page, "right");

    await expect(cards).toHaveCount(initialCount - 1, { timeout: 3_000 });

    // swipe-right ARCHIVES (archival_status -> 'archived'), not delete.
    const [user] = await supaGet("users", "google_id=eq.test-user&select=id");
    const archived = await supaGet("items", `user_id=eq.${user.id}&archival_status=eq.archived&select=id`);
    expect(archived.length).toBe(1);
  });
});
