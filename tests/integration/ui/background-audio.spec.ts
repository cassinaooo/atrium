import { test, expect, supaInsert } from "./_fixtures";
import type { Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seed(uid: string, rows: Record<string, unknown>[]): Promise<{ id: string }[]> {
  return supaInsert<{ id: string }>("snippets", rows);
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Long enough (>~30s) to clear the paragraph-coalescing floor so the two paragraphs
// stay TWO clips (this exercises the multi-clip gapless transition).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

// Record the <audio> element's lifecycle events in-page so we can prove what
// happened across a clip transition. 'emptied' is the teardown signature: the
// per-clip engine does removeAttribute('src')+load() between clips, which fires
// 'emptied' and momentarily pauses — the silent gap that drops Android audio
// focus. A gapless engine fires neither.
async function instrumentAudio(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __audioLog?: Array<{ type: string; t: number; paused: boolean }> };
    w.__audioLog = [];
    const el = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    if (!el) throw new Error("player-audio element not found");
    for (const type of ["emptied", "loadstart", "pause", "play", "playing", "ended", "stalled"]) {
      el.addEventListener(type, () => w.__audioLog!.push({ type, t: el.currentTime, paused: el.paused }));
    }
  });
}
const readLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __audioLog: Array<{ type: string; t: number; paused: boolean }> }).__audioLog);

test.describe("Background-audio continuity", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  // A two-clip queue. "Listen to all" was removed, so we build the queue from a
  // single snippet's TWO PARAGRAPHS — paragraph playback is also a multi-clip
  // queue, exercising the same gapless / no-teardown invariant. Status reads
  // "{title} - {n}/2".
  async function startQueueOfTwo(page: Page, uid: string) {
    const [snip] = await seed(uid, [
      { user_id: uid, title: "Two Para Snippet", body_markdown: `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`, position: 1 },
    ]);
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/app/passages/${snip.id}`);
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await instrumentAudio(page);
    await play.click();
    await expect(page.getByTestId("mini-status")).toContainText("1/2", { timeout: 20_000 });
  }

  test("auto-advancing from clip 1 to clip 2 never tears the element down (no gap)", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    // Let it advance to the second clip ON ITS OWN (no next() click).
    await expect(page.getByTestId("mini-status")).toContainText("2/2", { timeout: 30_000 });

    const log = await readLog(page);
    // The invariant is "no element TEARDOWN/REBUILD between clips". Its signature
    // is 'emptied' + 'loadstart' (removeAttribute('src')+load() then a new src) —
    // and crucially those happen only ONCE, at initial load, before the first
    // 'playing'. So after the first 'playing' the gapless engine produces ZERO of
    // them; the old per-clip engine produces a fresh pair at every transition.
    //
    // We deliberately do NOT assert on 'pause': these fixture clips are ~0.5s, so
    // the whole 2-clip queue can finish before we read the log, and the LEGITIMATE
    // end-of-queue pause would race into the window. 'emptied'/'loadstart' have no
    // such terminal event, so they're the robust, non-flaky signal.
    const firstPlaying = log.findIndex((e) => e.type === "playing");
    const during = firstPlaying >= 0 ? log.slice(firstPlaying + 1) : log;
    const teardown = during.filter((e) => e.type === "emptied" || e.type === "loadstart");
    expect(teardown, `unexpected teardown/rebuild between clips: ${JSON.stringify(log)}`).toHaveLength(0);
  });

  test("the same <audio> element instance is reused across the transition", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    const audio = page.getByTestId("player-audio");
    // Tag the element node, advance, and confirm it's the very same node.
    await audio.evaluate((el) => ((el as HTMLAudioElement & { __tag?: number }).__tag = 1234));
    await expect(page.getByTestId("mini-status")).toContainText("2/2", { timeout: 30_000 });
    const tag = await audio.evaluate((el) => (el as HTMLAudioElement & { __tag?: number }).__tag);
    expect(tag).toBe(1234);
  });

  test("page becoming hidden does NOT pause playback (regression guard)", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    await expect.poll(() => page.evaluate(() => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0);

    // Force document.hidden + dispatch visibilitychange, like backgrounding.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // The visibilitychange handler (if any) runs synchronously during dispatch, so
    // no arbitrary wait is needed — read paused right after. This guards that we have
    // NOT added a pause-on-hidden handler (the OS/browser keeps audio playing while
    // backgrounded); if someone wires document.hidden -> pause, this flips to true.
    const paused = await page.evaluate(() => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).paused);
    expect(paused).toBe(false);
  });
});
