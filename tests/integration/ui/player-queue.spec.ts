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
async function seed(uid: string, rows: object[]): Promise<{ id: string }[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/snippets`, { method: "POST", headers: { ...headers(), Prefer: "return=representation" }, body: JSON.stringify(rows) });
  return r.json();
}

// Real (decodable) fMP4 audio the stub returns — same fixture as snippet-tts.spec.
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

test.describe.configure({ mode: "serial" });

test.describe("Audio queue player", () => {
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

  test("paragraph Play queues a snippet; tap-to-jump, mediaSession, persist across tabs", async ({ page }) => {
    // A snippet with TWO paragraphs → a two-clip queue (replaces the removed
    // "Listen to all"). Status reads "{title} - {n}/2".
    await seed(uid, [
      { user_id: uid, title: "Queue Test", body_markdown: "First paragraph.\n\nSecond paragraph.", position: 1 },
    ]);

    // Stub every /tts request with the fixture audio — never hit Vertex.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    // Open via the list (client-side) so history has /snippets for the back
    // button + persistence check later.
    await page.goto("/snippets");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 20_000 });
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // Mini-player appears, starts at the first paragraph.
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("Queue Test - 1/2");

    // Loads + exposes a finite duration -> the scrubber is enabled (seek works).
    const audio = page.getByTestId("player-audio");
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.duration), { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId("mini-seek")).toBeEnabled();

    // mediaSession metadata reflects the current snippet (lock-screen). Poll —
    // the React effect that sets it runs after state settles + a paint, so a
    // one-shot read races it.
    await expect
      .poll(() => page.evaluate(() => navigator.mediaSession?.metadata?.title ?? null), { timeout: 10_000 })
      .toBe("Queue Test");

    // Tap a paragraph to jump within the queue (no prev/next buttons now).
    await page.getByTestId("seg-1").click();
    await expect(page.getByTestId("mini-status")).toContainText("2/2");
    await page.getByTestId("seg-0").click();
    await expect(page.getByTestId("mini-status")).toContainText("1/2");

    // The player persists across client-side navigation (it lives in the root
    // layout). Back to the list (the snippet screen has no tabs), then a tab.
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(/\/snippets$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible();
    await page.getByTestId("tab-archive").click();
    await expect(page).toHaveURL(/\/archive$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible();
    await expect(page.getByTestId("mini-status")).toContainText("Queue Test");
  });
});
