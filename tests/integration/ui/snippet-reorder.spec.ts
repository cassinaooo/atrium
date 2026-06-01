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

async function reseedSnippets() {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) throw new Error("test-user not found in DB");
  const userId = users[0].id;

  await supaDelete("snippets", `user_id=eq.${userId}`);
  await supaInsert("snippets", [
    { user_id: userId, title: "Snip Alpha", body_markdown: "alpha body", position: 1 },
    { user_id: userId, title: "Snip Beta", body_markdown: "beta body", position: 2 },
    { user_id: userId, title: "Snip Gamma", body_markdown: "gamma body", position: 3 },
  ]);
}

test.describe.configure({ mode: "serial" });

test.describe("Snippet drag to reorder", () => {
  test.beforeAll(async () => {
    await reseedSnippets();
  });

  test("drag snippet 3 to position 1 reorders DOM and persists to API", async ({ page }) => {
    await page.goto("/snippets");
    const cards = page.locator('[data-testid="snippet-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    await expect(cards.nth(0)).toContainText("Snip Alpha");
    await expect(cards.nth(1)).toContainText("Snip Beta");
    await expect(cards.nth(2)).toContainText("Snip Gamma");

    const box3 = await cards.nth(2).boundingBox();
    const box1 = await cards.nth(0).boundingBox();
    if (!box3 || !box1) throw new Error("Could not get card bounding boxes");

    const dragX = box3.x + box3.width / 2;
    const dragStartY = box3.y + box3.height / 2;
    const dropY = box1.y + 4;

    const reorderDone = page.waitForResponse(
      (resp) => resp.url().includes("/api/snippets/reorder") && resp.status() === 200,
      { timeout: 15_000 }
    );

    // Desktop PointerSensor activates after 10px movement.
    await page.mouse.move(dragX, dragStartY);
    await page.mouse.down();
    await page.mouse.move(dragX, dragStartY - 15);
    const steps = 25;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(dragX, dragStartY - 15 + ((dropY - (dragStartY - 15)) * i) / steps);
    }
    await page.mouse.up();

    await expect(cards.nth(0)).toContainText("Snip Gamma", { timeout: 3_000 });
    await expect(cards.nth(1)).toContainText("Snip Alpha");
    await expect(cards.nth(2)).toContainText("Snip Beta");

    await reorderDone;
    const apiOrder = await page.evaluate(async () => {
      const res = await fetch("/api/snippets");
      const { snippets } = await res.json();
      return (snippets as { title: string }[]).map((s) => s.title);
    });
    expect(apiOrder[0]).toBe("Snip Gamma");
    expect(apiOrder[1]).toBe("Snip Alpha");
    expect(apiOrder[2]).toBe("Snip Beta");
  });
});
