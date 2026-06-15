import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

test.describe("Spoken-sentence highlight", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("highlights the spoken sentence within the paragraph and advances with playback", async ({
    page,
    uid,
  }) => {
    // One paragraph, four clearly-separated sentences.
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

    // The paragraph is split into per-sentence spans (client-side, post-hydration).
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    // Play -> the mini-player appears and the paragraph becomes the active block.
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // The active SENTENCE is driven by per-paragraph playback progress. Drive it
    // deterministically by seeking the (paused) audio element instead of relying
    // on the short fixture's wall-clock timing.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    const seekTo = async (frac: number) =>
      page.evaluate((f) => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
        a.pause();
        a.currentTime = a.duration * f;
        a.dispatchEvent(new Event("timeupdate"));
      }, frac);

    const active = page.locator('[data-testid="seg-0"] [data-active-sentence="true"]');
    const activeIndex = async () =>
      Number((await active.first().getAttribute("data-sentence")) ?? "-1");

    // Near the start -> the first sentence is the spoken one (exactly one active).
    await seekTo(0.04);
    await expect.poll(activeIndex).toBe(0);
    await expect(active).toHaveCount(1);

    // The active sentence resolves to the SINGLE correct style — a FILLED amber
    // highlight, never the outline/bounding-box state (a 2px ring around
    // un-filled text) that the decoupled box-shadow used to produce.
    await expect
      .poll(() =>
        active.first().evaluate((el) => getComputedStyle(el).backgroundColor)
      )
      .toBe("rgb(253, 230, 138)"); // amber-200, filled
    const style = await active.first().evaluate((el) => ({
      shadow: getComputedStyle(el).boxShadow,
      text: el.textContent ?? "",
    }));
    expect(style.shadow).toBe("none"); // no ring — one atomic fill
    // The highlight ends at the sentence's last visible glyph: no trailing-space
    // bleed into the gap before the next sentence.
    expect(style.text).toBe(style.text.trimEnd());
    expect(style.text).toBe(style.text.trimStart());

    // Near the end -> a later sentence is the spoken one (still exactly one).
    await seekTo(0.97);
    await expect.poll(activeIndex).toBeGreaterThan(0);
    await expect(active).toHaveCount(1);
  });
});
