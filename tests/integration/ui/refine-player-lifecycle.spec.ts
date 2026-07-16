import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// The player must not outlive — or survive a content change to — the passage it
// belongs to: leaving the passage hard-stops the audio (not just hides the bar), and
// starting a refine resets the player so nothing keeps playing the now-stale content.

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph well past the coalescing floor so it stays its own segment. ".repeat(6);
const BODY = `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`;

async function seed(uid: string, extra: Record<string, unknown> = {}) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Lifecycle", body_markdown: BODY, position: 1, ...extra },
  ]);
  return row.id;
}

function audioPaused(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    return !a || a.paused;
  });
}

test("leaving the passage hard-stops its audio (no orphaned playback)", async ({ page, uid }) => {
  const id = await seed(uid);
  await page.route(/\/api\/passages\/[0-9a-f-]+\/tts/, async (r) => {
    await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
  });

  await page.goto(`/app/passages/${id}`);
  await page.getByTestId("snippet-play").click();
  await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => audioPaused(page)).toBe(false); // actually playing

  // Go back to home — the passage unmounts.
  await page.goto("/app");
  await expect(page.getByTestId("mini-player")).toHaveCount(0);
  // The global <audio> is paused + cleared (engine stopped), not left playing.
  await expect.poll(() => audioPaused(page)).toBe(true);
});

test("starting a refine resets the player (stale content stops playing)", async ({ page, uid }) => {
  const id = await seed(uid);
  await page.route(/\/api\/passages\/[0-9a-f-]+\/tts/, async (r) => {
    await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
  });
  // Hold the refine stream open so we observe the reset (not a promote).
  await page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "x-refine-prompt-version": "v2" }, body: BODY });
  });

  await page.goto(`/app/passages/${id}`);
  await page.getByTestId("snippet-play").click();
  await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => audioPaused(page)).toBe(false);

  await page.getByTestId("snippet-refine").click();
  await page.getByTestId("refine-run").click();

  // The player is reset the instant the refine begins.
  await expect(page.getByTestId("mini-player")).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => audioPaused(page)).toBe(true);
});
