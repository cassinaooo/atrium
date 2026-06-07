import { test, expect } from "@playwright/test";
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

async function reseedItems() {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) throw new Error("test-user not found in DB");
  const userId = users[0].id;

  await supaDelete("items", `user_id=eq.${userId}`);
  await supaInsert("items", [
    { user_id: userId, type: "link", title: "Menu Test Item A", url: "https://example.com/a", position: 1, is_read: false },
    { user_id: userId, type: "link", title: "Menu Test Item B", url: "https://example.com/b", position: 2, is_read: false },
    { user_id: userId, type: "link", title: "Menu Test Item C", url: "https://example.com/c", position: 3, is_read: false },
  ]);
}

// Card actions moved from swipe/long-press to a 3-dots overflow menu (the iOS
// gesture-conflict fix). Hold is now reorder-only; a tap still opens the card.
test.describe.configure({ mode: "serial" });

test.describe("Card actions (3-dots menu)", () => {
  test.beforeEach(async ({ page }) => {
    await reseedItems();
    await page.goto("/");
    // First /-route hit cold-compiles in dev — allow generous time.
    await expect(page.locator('[data-testid="item-card"]').first()).toBeVisible({
      timeout: 20_000,
    });
  });

  test("tapping a link card opens its URL in a new tab", async ({ page }) => {
    const card = page.locator('[data-testid="item-card"]').first();
    const [popup] = await Promise.all([page.waitForEvent("popup"), card.click()]);
    expect(popup.url()).toContain("example.com");
    await popup.close();
  });

  test("tapping the 3-dots button opens the menu and does NOT open the card", async ({ page }) => {
    const card = page.locator('[data-testid="item-card"]').first();
    let popupOpened = false;
    page.on("popup", () => (popupOpened = true));

    await card.getByTestId("card-menu-button").click();
    await expect(card.getByTestId("card-menu")).toBeVisible();
    expect(popupOpened).toBe(false);
  });

  test("menu → Archive removes the item from the active list", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();
    expect(initial).toBeGreaterThan(0);

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-archive").click();

    await expect(cards).toHaveCount(initial - 1, { timeout: 5_000 });
  });

  test("menu → Delete removes the item from the active list", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    const initial = await cards.count();

    const first = cards.first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-delete").click();

    await expect(cards).toHaveCount(initial - 1, { timeout: 5_000 });
  });

  test("menu → Share opens the share sheet", async ({ page }) => {
    const first = page.locator('[data-testid="item-card"]').first();
    await first.getByTestId("card-menu-button").click();
    await first.getByTestId("card-menu-share").click();

    await expect(page.getByTestId("share-sheet")).toBeVisible({ timeout: 5_000 });
  });

  test("an open menu layers above the next card (its ⋯ button doesn't poke through)", async ({ page }) => {
    const cards = page.locator('[data-testid="item-card"]');
    await cards.first().getByTestId("card-menu-button").click();
    await expect(page.getByTestId("card-menu").first()).toBeVisible();

    // The dropdown overlaps the second card. At the second card's ⋯ button
    // location the topmost element must belong to the OPEN menu (its z-50 escapes
    // the per-card stacking context) — not the second card's own ⋯ button.
    const hit = await page.evaluate(() => {
      const all = [...document.querySelectorAll("[data-testid=item-card]")];
      const btn2 = all[1].querySelector("[data-testid=card-menu-button]") as HTMLElement;
      const r = btn2.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { inMenu: !!top?.closest("[data-testid=card-menu]"), isCard2Button: btn2.contains(top) };
    });
    expect(hit.inMenu).toBe(true);
    expect(hit.isCard2Button).toBe(false);
  });
});
