import { test, expect, type Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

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
  if (!users?.[0]?.id) throw new Error("test-user not found in DB — run: supabase db query \"INSERT INTO users (google_id, email, name) VALUES ('test-user', 'test@test.com', 'Test') ON CONFLICT (google_id) DO NOTHING\" --local");
  const userId = users[0].id;

  await supaDelete("items", `user_id=eq.${userId}`);
  // The Archive tab is now a unified view of archived items AND archived
  // snippets, so clear snippets too for a deterministic empty state.
  await supaDelete("snippets", `user_id=eq.${userId}`);
  await supaInsert("items", [
    {
      user_id: userId,
      type: "link",
      title: "Active Archive Test Item",
      url: "https://example.com/active",
      position: 1,
      is_read: false,
      archival_status: "active",
    },
    {
      user_id: userId,
      type: "link",
      title: "Archived Archive Test Item",
      url: "https://example.com/archived",
      position: 2,
      is_read: false,
      archival_status: "archived",
    },
  ]);
}

async function swipeCard(page: Page, card: ReturnType<Page["locator"]>, direction: "left" | "right") {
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

test.describe.configure({ mode: "serial" });

test.describe("Archived view", () => {
  // Reseed before EACH test (not once in beforeAll) so a CI retry of any test starts
  // from a known state instead of the mutated leftovers of a prior run.
  test.beforeEach(async ({ page }) => {
    await reseedItems();
    await page.goto("/");
    await expect(page.locator('[data-testid="item-card"]').first()).toBeVisible({ timeout: 10_000 });
  });

  test("active tab shows only active items", async ({ page }) => {
    await expect(page.getByText("Active Archive Test Item")).toBeVisible();
    await expect(page.getByText("Archived Archive Test Item")).not.toBeVisible();
  });

  test("archive tab shows only archived items", async ({ page }) => {
    await page.locator('[data-testid="tab-archive"]').click();

    await expect(page.getByText("Archived Archive Test Item")).toBeVisible({ timeout: 20_000 }); // first hit to the /archive route lazy-compiles
    await expect(page.getByText("Active Archive Test Item")).not.toBeVisible();
  });

  test("archive tab shows empty state when no archived items exist (after unarchiving)", async ({ page }) => {
    await page.locator('[data-testid="tab-archive"]').click();
    await expect(page.getByText("Archived Archive Test Item")).toBeVisible({ timeout: 20_000 }); // first hit to the /archive route lazy-compiles

    const card = page.locator('[data-testid="item-card"]').first();
    await swipeCard(page, card, "right");

    await expect(page.locator('[data-testid="item-card"]')).toHaveCount(0, { timeout: 5_000 });
    await expect(page.getByText("Nothing archived yet")).toBeVisible();
  });
});
