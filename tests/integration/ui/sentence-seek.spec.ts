import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// The reading text is also a seek surface: tapping a SENTENCE seeks the audio to
// that sentence's estimated start time (per-paragraph progress, weighted by
// length) and plays from there — the inverse of the spoken-sentence highlight.
test.describe("Sentence-level seeking", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("tapping a later sentence seeks the audio forward to that sentence", async ({
    page,
    uid,
  }) => {
    // One paragraph, four clearly-separated sentences (so a later one starts well
    // past the beginning).
    const id = await insert(uid, {
      title: "Lighthouse",
      body_markdown:
        "The old lighthouse stood at the edge of the cliff. For a century it had guided ships past the rocks. Its keeper climbed the stairs each evening. He trusted the light more than people.",
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });

    // Sentences get wrapped client-side after hydration.
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    // Start playback (so we own a current clip with a known duration).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    const duration = await page.evaluate(
      () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).duration
    );

    // Tap the THIRD sentence (index 2) — it starts roughly halfway through the
    // paragraph. We have this clip's audio, so it's an immediate forward seek.
    await page.locator('[data-testid="seg-0"] [data-sentence="2"]').click();

    // The playhead jumped forward into that sentence's region (not replaying from
    // the top), and the highlight resolves onto sentence 2 or later.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement)
                .currentTime
          ),
        { timeout: 5000 }
      )
      .toBeGreaterThan(duration * 0.35);

    const active = page.locator('[data-testid="seg-0"] [data-active-sentence="true"]');
    await expect
      .poll(async () => Number((await active.first().getAttribute("data-sentence")) ?? "-1"))
      .toBeGreaterThanOrEqual(2);
  });

  test("dragging the seeker highlights the sentence live (decoupled from playback time)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Lighthouse",
      body_markdown:
        "The old lighthouse stood at the edge of the cliff. For a century it had guided ships past the rocks. Its keeper climbed the stairs each evening. He trusted the light more than people.",
      position: 1,
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => page.locator('[data-testid="seg-0"] [data-sentence]').count(), { timeout: 15_000 })
      .toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });

    // Park the (paused) playhead near the END so the time-driven highlight sits on
    // a LATE sentence — then drag the seeker to the very start and assert the
    // highlight jumps to sentence 0. That only holds if the drag preview drives the
    // highlight independently of the playback position.
    const active = page.locator('[data-testid="seg-0"] [data-active-sentence="true"]');
    const activeIndex = async () =>
      Number((await active.first().getAttribute("data-sentence")) ?? "-1");
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.pause();
      a.currentTime = a.duration * 0.97;
      a.dispatchEvent(new Event("timeupdate"));
    });
    await expect.poll(activeIndex).toBeGreaterThan(0);

    // Drag the seeker to 0 (a real change from the parked ~0.97 position) — React's
    // onChange fires, it snaps to the first sentence, and the preview highlights it.
    await page.evaluate(() => {
      const inp = document.querySelector('[data-testid="mini-seek"]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inp), "value")!.set!;
      setter.call(inp, "0");
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect.poll(activeIndex).toBe(0);
    await expect(active).toHaveCount(1);
  });
});
