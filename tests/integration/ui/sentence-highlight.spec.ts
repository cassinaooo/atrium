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
    // One paragraph, four clearly-separated sentences. Each is LONG (well over the
    // ~3s chunk floor) so it survives as its own chunk — short prose would merge to
    // a single chunk (see sentence-split chunkRanges).
    const id = await insert(uid, {
      title: "Lighthouse",
      body_markdown: [
        "The old lighthouse stood at the very edge of the windswept cliff, where for well over a hundred years its patient beam had faithfully guided countless weary ships safely past the jagged rocks below.",
        "Every single evening without fail the ageing keeper climbed the long spiral staircase to tend the lamp, trusting that steady golden light far more than he had ever trusted the people down in the harbour town.",
        "When the wild autumn storms came rolling in across the cold grey northern sea he would sit beside the great glass lantern and listen to the wind howling against the thick stone walls until the first pale light of dawn.",
        "In all of those long and solitary years he never once allowed the flame to falter or die, because he understood that somewhere far out in the darkness a frightened sailor was always counting on him to keep it burning.",
      ].join(" "),
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/snippets/${id}`);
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
    // WAIT for playback to actually start (!a.paused) before the seek-driven asserts:
    // the SR lead-in beat (#201, ~1s) resumes the element on its own, and if it fires
    // during a later paused window it advances the active sentence off the one we seeked
    // to. Once it has fired it won't resume us again, so our pauses stay frozen.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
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

    // The active sentence resolves to the SINGLE correct style — a FILLED soft
    // accent wash (--lamp), never the outline/bounding-box state (a 2px ring
    // around un-filled text) that the decoupled box-shadow used to produce.
    await expect
      .poll(() =>
        active.first().evaluate((el) => getComputedStyle(el).backgroundColor)
      )
      .toBe("rgba(167, 94, 12, 0.2)"); // --lamp, filled
    const style = await active.first().evaluate((el) => ({
      shadow: getComputedStyle(el).boxShadow,
      text: el.textContent ?? "",
    }));
    expect(style.shadow).toBe("none"); // no ring — one atomic fill
    // The highlight ends at the sentence's last visible glyph: no trailing-space
    // bleed into the gap before the next sentence.
    expect(style.text).toBe(style.text.trimEnd());
    expect(style.text).toBe(style.text.trimStart());

    // The highlight must SURVIVE the ~4Hz timeupdate re-renders (the flicker
    // bug: each timeupdate re-committed the paragraph's dangerouslySetInnerHTML,
    // recreating the spans and wiping the imperatively-applied highlight a frame
    // before the rAF re-applied it). Stamp the active span with a marker React
    // doesn't know about; if the node is recreated the marker is lost. Drive
    // several timeupdate re-renders (staying within sentence 0) and assert it
    // persists — i.e. the same DOM node carries the highlight throughout.
    await active.first().evaluate((el) => el.setAttribute("data-flicker-probe", "1"));
    for (const f of [0.06, 0.08, 0.1, 0.12]) await seekTo(f);
    await page.waitForTimeout(300); // let any stray re-renders flush
    const probe = page.locator('[data-testid="seg-0"] [data-flicker-probe="1"]');
    await expect(probe).toHaveCount(1);
    await expect(probe).toHaveAttribute("data-active-sentence", "true");
    await expect(probe).toHaveAttribute("data-sentence", "0");

    // Near the end -> a later sentence is the spoken one (still exactly one).
    await seekTo(0.97);
    await expect.poll(activeIndex).toBeGreaterThan(0);
    await expect(active).toHaveCount(1);
  });
});
