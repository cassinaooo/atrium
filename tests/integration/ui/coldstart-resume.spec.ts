import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

// 125s of silence — a resume clip LONGER than the engine's MAX_BUFFER_AHEAD (90s).
const LONG_AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/long-silence.m4a"));

const TALL = [0, 1, 2, 3]
  .map(
    (p) =>
      `Paragraph ${p + 1} opens with a long sentence that comfortably clears the minimum chunk length so the reader keeps it as its own seekable segment without coalescing it away. ` +
      `It continues with a second roomy sentence, full of clauses and commas, padding the paragraph's height so the document scrolls and later paragraphs start far below the top of the screen. ` +
      `It closes with a third generous sentence so this block occupies a tall slice of the page on its own before the next paragraph begins.`
  )
  .join("\n\n");

const setMark = (page: import("@playwright/test").Page, id: string, seg: number, sentence: number) =>
  page.evaluate(
    ({ id, seg, sentence }) => localStorage.setItem(`playback:last:${id}`, JSON.stringify({ seg, sentence })),
    { id, seg, sentence }
  );

const segTop = (page: import("@playwright/test").Page, seg: number) =>
  page.evaluate((seg) => {
    const el = document.querySelector(`[data-testid="seg-${seg}"]`);
    return el ? el.getBoundingClientRect().top : NaN;
  }, seg);

const miniDisabled = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const b = document.querySelector('[data-testid="mini-player"] button[aria-label]') as HTMLButtonElement | null;
    return b?.disabled ?? null;
  });

const audioState = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    return { cur: a?.currentTime ?? -1, paused: a?.paused ?? null };
  });

// Regression for the cold-start hang: opening a passage whose resume paragraph is a
// COLD clip LONGER than MAX_BUFFER_AHEAD (90s) used to leave the docked player stuck
// disabled ("rendering") forever — the gapless pump halted at the cap while paused,
// the clip's length never finalized, and nothing re-drove it without a play/seek
// interaction. The resume paragraph here is seg 2 (NON-last, so it never gets
// endOfStream's incidental durationchange — it must finalize via the boundary-record
// emit). It must un-hang on its own, stage PAUSED at the saved sentence, NOT scroll,
// and keep Continue/Restart.
test.describe("Cold-start resume on a >90s clip", () => {
  test.beforeEach(async () => test.setTimeout(120_000));

  test("un-hangs while staged paused, does not scroll, and Continue plays + follows", async ({ page, uid }) => {
    const id = await insert(uid, { title: "LongResume", body_markdown: TALL, position: 1 });
    // Cold stream: the COMPLETE long fixture, no X-Audio-Duration. Chromium delivers
    // the fetch body in ~64KB chunks, so back-pressure engages mid-clip exactly like
    // real cold synthesis. A small delay mimics cold synth latency.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await new Promise((res) => setTimeout(res, 300));
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: LONG_AUDIO });
    });

    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-3")).toBeVisible({ timeout: 30_000 });

    // Resume in paragraph 3 (index 2) — below the fold, a NON-last clip.
    await setMark(page, id, 2, 1);
    await page.reload();
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 30_000 });
    await expect(page.getByTestId("snippet-restart")).toBeVisible();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 30_000 });

    // CORE REGRESSION: the docked player un-hangs on its own — the play button stops
    // being disabled ("rendering") with NO interaction. (Pre-fix: disabled forever.)
    await expect.poll(() => miniDisabled(page), { timeout: 30_000 }).toBe(false);

    // Staged PAUSED at the saved sentence: audio is positioned past the clip start
    // (the on-load paused seek landed) and is NOT playing.
    const staged = await audioState(page);
    expect(staged.paused).toBe(true);
    expect(staged.cur).toBeGreaterThan(1);

    // It must NOT have scrolled the resume paragraph (seg-2) up while staged — stays
    // far below the fold through the cold window.
    await page.waitForTimeout(1500);
    const topStaged = await segTop(page, 2);
    expect(topStaged).toBeGreaterThan(500);
    expect((await audioState(page)).paused).toBe(true); // still paused — no auto-play

    // Continue → genuine takeover: now PLAYING, and the view follows (seg-2 comes up).
    await page.getByTestId("snippet-play").click();
    await expect.poll(() => audioState(page).then((s) => s.paused), { timeout: 20_000 }).toBe(false);
    await expect.poll(() => segTop(page, 2), { timeout: 20_000 }).toBeLessThan(topStaged - 120);
  });
});
