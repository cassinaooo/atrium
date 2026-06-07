import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so the test process can reach the local Supabase REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const headers = () => ({ apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" });

async function userId(): Promise<string> {
  const r = await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user&select=id`, { headers: headers() });
  const rows = await r.json();
  if (!rows?.[0]?.id) throw new Error("test-user not found — seed it (see AGENTS.md)");
  return rows[0].id;
}
async function clearSnippets(uid: string) {
  await fetch(`${SUPA_URL}/rest/v1/snippets?user_id=eq.${uid}`, { method: "DELETE", headers: headers() });
}
async function insert(uid: string, row: object): Promise<string> {
  const r = await fetch(`${SUPA_URL}/rest/v1/snippets`, {
    method: "POST",
    headers: { ...headers(), Prefer: "return=representation" },
    body: JSON.stringify([{ user_id: uid, ...row }]),
  });
  return ((await r.json()) as { id: string }[])[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

test.describe.configure({ mode: "serial" });

test.describe("Paragraph playback + highlight", () => {
  let uid: string;
  test.beforeAll(async () => {
    uid = await userId();
  });
  test.beforeEach(async () => {
    test.setTimeout(90_000);
    await clearSnippets(uid);
  });
  test.afterAll(async () => {
    await clearSnippets(uid);
  });

  test("Play highlights the current paragraph; next + tap move the highlight", async ({ page }) => {
    // Three paragraphs (blank-line separated) -> three segments/tracks.
    const id = await insert(uid, {
      title: "Magnifica",
      body_markdown: "First paragraph here.\n\nSecond paragraph here.\n\nThird paragraph here.",
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/snippets/${id}`);

    // The rendered view shows discrete, tappable paragraph blocks.
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-2")).toBeVisible();

    // Play -> first paragraph becomes active (highlighted).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");

    // Tap the second paragraph -> highlight moves there (paragraph navigation is
    // by tapping now; the player has no prev/next buttons).
    await page.getByTestId("seg-1").click();
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-0")).not.toHaveAttribute("data-active", "true");

    // Tap the third paragraph -> it becomes active (jump-to-here).
    await page.getByTestId("seg-2").click();
    await expect(page.getByTestId("seg-2")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");
  });
});
