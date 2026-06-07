import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so we can seed via the local Supabase REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const headers = {
  apikey: SUPA_KEY,
  Authorization: `Bearer ${SUPA_KEY}`,
  "Content-Type": "application/json",
};

async function userId(): Promise<string> {
  const r = await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user&select=id`, { headers });
  const u = await r.json();
  return u[0].id;
}
async function del(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers });
}
async function insert(table: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=representation" },
    body: JSON.stringify(rows),
  });
}

test.describe.configure({ mode: "serial" });

test.describe("Card visual refresh (PR1)", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await userId();
  });

  test.beforeEach(async () => {
    await del("items", `user_id=eq.${uid}`);
    await del("snippets", `user_id=eq.${uid}`);
    await insert("items", [
      {
        user_id: uid,
        type: "link",
        title: "A Reasonably Long Article Title That Should Be Truncated To One Line On The Card",
        url: "https://example.com/article",
        favicon_url: "https://example.com/favicon.ico",
        excerpt: "An excerpt that gives a little context about the linked article.",
        position: 1,
        is_read: false,
        archival_status: "active",
      },
    ]);
    await insert("snippets", [
      {
        user_id: uid,
        title: "A Snippet With A Long Title That Also Should Be Truncated To One Single Line",
        body_markdown: "Some body text with several words to drive the word count footer.",
        position: 1,
        archival_status: "active",
      },
    ]);
  });

  test("link cards show a thumbnail and no 'Link' type badge", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("item-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // A square site-logo thumbnail is present.
    await expect(card.getByTestId("card-thumbnail")).toBeVisible();

    // The 'Link' type badge is gone (type is inferrable from the URL footer).
    await expect(card.getByText("Link", { exact: true })).toHaveCount(0);
    // The hostname footer still surfaces the URL.
    await expect(card).toContainText("example.com");
  });

  test("snippet cards show a thumbnail and no 'Snippet' type badge", async ({ page }) => {
    await page.goto("/snippets");
    const card = page.getByTestId("snippet-card").first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    await expect(card.getByTestId("card-thumbnail")).toBeVisible();
    await expect(card.getByText("Snippet", { exact: true })).toHaveCount(0);
    // Stats footer (word count / listen time) stands in for the type.
    await expect(card).toContainText("min listen");
  });

  test("card title renders on a single line (truncate, no wrap)", async ({ page }) => {
    await page.goto("/");
    const title = page
      .getByTestId("item-card")
      .first()
      .locator("span.truncate")
      .first();
    await expect(title).toBeVisible({ timeout: 20_000 });

    // whitespace-nowrap (from Tailwind's `truncate`) keeps it to one line.
    await expect(title).toHaveCSS("white-space", "nowrap");
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
  });
});
