import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test. Mirrors player-queue.spec.ts.
async function seed(rows: Record<string, unknown>[]): Promise<{ id: string }[]> {
  return supaInsert<{ id: string }>("snippets", rows);
}

// A long, decodable fMP4 clip so playback stays active while we cycle speed.
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));

const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

// Open the seeded passage and start playback → the docked player with the speed
// control is on screen. Returns the passage id (for the persistence reopen).
async function openAndPlay(page: import("@playwright/test").Page): Promise<string> {
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO });
  });
  await page.goto("/app/snippets");
  await page.getByTestId("snippet-card-link").first().click();
  await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 20_000 });
  await page.getByTestId("snippet-play").click();
  await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
  return page.url().match(/snippets\/([0-9a-f-]+)/)![1];
}

const rateOf = (page: import("@playwright/test").Page) =>
  page.getByTestId("player-audio").evaluate((el: HTMLAudioElement) => el.playbackRate);

test.describe("TTS playback speed control", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("renders as a play-button-sized square, right-aligned, replacing the arrows", async ({ page, uid }) => {
    await seed([{ user_id: uid, title: "Speed Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
    await openAndPlay(page);

    const speed = page.getByTestId("mini-speed");
    const play = page.getByTestId("mini-play");
    await expect(speed).toBeVisible();

    // Exactly the play button's size, and a SQUARE (not the play button's circle —
    // a hollow circle beside the filled circle reads as mis-padded, so it's square
    // with the design's sharp 2px corners).
    const [sBox, pBox] = [await speed.boundingBox(), await play.boundingBox()];
    expect(sBox).not.toBeNull();
    expect(pBox).not.toBeNull();
    expect(Math.round(sBox!.width)).toBe(Math.round(pBox!.width));
    expect(Math.round(sBox!.height)).toBe(Math.round(pBox!.height));
    expect(Math.round(sBox!.width)).toBe(Math.round(sBox!.height)); // equal sides → square
    const radius = await speed.evaluate((el) => getComputedStyle(el).borderRadius);
    expect(radius).not.toBe("50%"); // not a circle
    expect(parseFloat(radius)).toBeLessThanOrEqual(4); // sharp square corners

    // Right-aligned: play on the far left, the title between, speed on the far
    // right — so the title/paragraph-count get the reclaimed width.
    const title = page.getByTestId("mini-status");
    const tBox = await title.boundingBox();
    expect(pBox!.x).toBeLessThan(tBox!.x); // play left of title
    expect(sBox!.x).toBeGreaterThan(tBox!.x + tBox!.width - 1); // speed right of title
    // Speed is the last control — its right edge hugs the player's right inset.
    const rowRight = await page.getByTestId("mini-player").evaluate((el) => el.getBoundingClientRect().right);
    expect(sBox!.x + sBox!.width).toBeGreaterThan(rowRight - 40);

    // The prev/next paragraph arrows are gone: the old `.mini-step` buttons no
    // longer exist, and the control row now holds exactly two buttons — the play
    // button and the speed control. (A role query can't assert this: the whole
    // player is aria-hidden, so getByRole finds nothing inside it either way.)
    await expect(page.locator(".mini-step")).toHaveCount(0);
    await expect(page.locator(".mini-row > button")).toHaveCount(2);
  });

  test("tapping cycles 1×→1.25×→1.5×→2×→3× and wraps, driving the audio rate", async ({ page, uid }) => {
    await seed([{ user_id: uid, title: "Cycle Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
    await openAndPlay(page);

    const speed = page.getByTestId("mini-speed");
    // Default 1×, and the element is playing at 1×.
    await expect(speed).toHaveText("1×");
    await expect.poll(() => rateOf(page)).toBe(1);

    // Each label in the cycle, and the <audio> element's playbackRate follows.
    const cycle: [string, number][] = [
      ["1.25×", 1.25],
      ["1.5×", 1.5],
      ["2×", 2],
      ["3×", 3],
      ["1×", 1], // wraps back to the start
    ];
    for (const [label, rate] of cycle) {
      await speed.click({ delay: 40 });
      await expect(speed).toHaveText(label);
      await expect.poll(() => rateOf(page)).toBe(rate);
    }
  });

  test("persists the chosen speed on-device across a reload", async ({ page, uid }) => {
    await seed([{ user_id: uid, title: "Persist Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
    await openAndPlay(page);

    const speed = page.getByTestId("mini-speed");
    await speed.click({ delay: 40 }); // → 1.25×
    await speed.click({ delay: 40 }); // → 1.5×
    await expect(speed).toHaveText("1.5×");
    // Written to localStorage (client-only persistence).
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("playback:speed")))
      .toBe("1.5");

    // Reload + reopen the passage → the speed control comes back at 1.5× and the
    // element plays at 1.5× (the engine re-asserts it on the fresh clip load).
    await page.reload();
    await openAndPlay(page);
    await expect(page.getByTestId("mini-speed")).toHaveText("1.5×");
    await expect.poll(() => rateOf(page)).toBe(1.5);
  });
});
