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
async function seedSnippet(uid: string): Promise<string> {
  await fetch(`${SUPA_URL}/rest/v1/snippets?user_id=eq.${uid}`, { method: "DELETE", headers });
  const r = await fetch(`${SUPA_URL}/rest/v1/snippets`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=representation" },
    body: JSON.stringify([
      { user_id: uid, title: "Polish Test Snippet", body_markdown: "Para one.\n\nPara two.", position: 1 },
    ]),
  });
  return (await r.json())[0].id;
}

test.describe.configure({ mode: "serial" });

test.describe("Snippet screen polish (PR4)", () => {
  let id: string;

  test.beforeAll(async () => {
    id = await seedSnippet(await userId());
  });

  test("no type badge; Play/Edit are icon-only and Play is right-aligned by the title", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    const title = page.locator("h1", { hasText: "Polish Test Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    // No "Snippet" type badge on the screen.
    await expect(page.getByText("Snippet", { exact: true })).toHaveCount(0);

    // Play and Edit are icon-only (no text labels).
    const play = page.getByTestId("snippet-play");
    const edit = page.getByTestId("snippet-edit-button");
    await expect(play).not.toContainText("Play");
    await expect(edit).not.toContainText("Edit");

    // Play is right-aligned and on the same row as the title (its left edge is
    // to the right of the title's left edge; tops roughly aligned).
    const tb = await title.boundingBox();
    const pb = await play.boundingBox();
    expect(tb && pb).toBeTruthy();
    expect(pb!.x).toBeGreaterThan(tb!.x);
    expect(Math.abs(pb!.y - tb!.y)).toBeLessThan(40);
  });

  test("no Markdown/Raw-HTML view tabs in the viewer", async ({ page }) => {
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("view-markdown")).toHaveCount(0);
    await expect(page.getByTestId("view-html")).toHaveCount(0);
  });
});
