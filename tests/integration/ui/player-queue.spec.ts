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
async function seed(uid: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/snippets`, { method: "POST", headers: { ...headers(), Prefer: "return=minimal" }, body: JSON.stringify(rows) });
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

  test("'Listen to all' queues snippets; next/prev, mediaSession, persist across tabs", async ({ page }) => {
    await seed(uid, [
      { user_id: uid, title: "First track", body_markdown: "First snippet body.", position: 1 },
      { user_id: uid, title: "Second track", body_markdown: "Second snippet body.", position: 2 },
    ]);

    // Stub every /tts request with the fixture audio — never hit Vertex.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto("/snippets");
    const listenAll = page.getByTestId("listen-to-all");
    await expect(listenAll).toBeVisible({ timeout: 20_000 });
    await listenAll.click();

    // Mini-player appears, starts at the first track.
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-title")).toHaveText("First track");

    // Loads + exposes a finite duration -> the scrubber is enabled (seek works).
    const audio = page.getByTestId("player-audio");
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.duration), { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId("mini-seek")).toBeEnabled();

    // mediaSession metadata reflects the current track (lock-screen). Poll — the
    // React effect that sets it runs after state settles + a paint, so a one-shot
    // read races it.
    await expect
      .poll(() => page.evaluate(() => navigator.mediaSession?.metadata?.title ?? null), { timeout: 10_000 })
      .toBe("First track");

    // Next / prev move through the queue.
    await page.getByTestId("mini-next").click();
    await expect(page.getByTestId("mini-title")).toHaveText("Second track");
    await page.getByTestId("mini-prev").click();
    await expect(page.getByTestId("mini-title")).toHaveText("First track");

    // The player persists across a tab navigation (it lives in the root layout):
    // the bar is still up and still showing one of the queued tracks. (We don't
    // pin the exact title — a clip may auto-advance while navigating.)
    await page.getByTestId("tab-archive").click();
    await expect(page).toHaveURL(/\/archive$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible();
    await expect(page.getByTestId("mini-title")).toHaveText(/track$/);
  });
});
