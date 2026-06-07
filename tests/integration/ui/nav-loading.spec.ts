import { test, expect } from "@playwright/test";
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
const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };

async function userId(): Promise<string> {
  const r = await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user&select=id`, { headers });
  return (await r.json())[0].id;
}
async function del(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers });
}
async function insert(table: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}

test.describe.configure({ mode: "serial" });

test.describe("Top bar + loading states (PR3)", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await userId();
    await del("items", `user_id=eq.${uid}`);
    await del("snippets", `user_id=eq.${uid}`);
    await insert("items", [
      { user_id: uid, type: "link", title: "Nav Test Link", url: "https://example.com/n", position: 1, is_read: false, archival_status: "active" },
    ]);
    await insert("snippets", [
      { user_id: uid, title: "Nav Test Snippet", body_markdown: "First paragraph.\n\nSecond paragraph.", position: 1, archival_status: "active" },
    ]);
  });

  test("the top bar no longer shows the 'Reader' word-mark", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });
    // The app header is the first <nav>; it must not contain the old title.
    const header = page.locator("nav").first();
    await expect(header).not.toContainText("Reader");
    await expect(page.getByRole("heading", { name: "Reader" })).toHaveCount(0);
  });

  test("the snippet screen shows a back button that returns to the list", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 20_000 });
    const back = page.getByTestId("back-button");
    await expect(back).toBeVisible();

    await back.click();
    await expect(page).toHaveURL(/\/snippets$/, { timeout: 10_000 });
  });

  test("the list shows a skeleton while data is loading", async ({ page }) => {
    // Delay the items fetch so the loading skeleton is observable.
    await page.route("**/api/items**", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });

    await page.goto("/");
    // Skeleton appears before the data resolves…
    await expect(page.getByTestId("list-skeleton")).toBeVisible({ timeout: 20_000 });
    // …then the real card replaces it.
    await expect(page.getByTestId("item-card").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("list-skeleton")).toHaveCount(0);
  });
});
