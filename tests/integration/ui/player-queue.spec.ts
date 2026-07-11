import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seed(rows: Record<string, unknown>[]): Promise<{ id: string }[]> {
  return supaInsert<{ id: string }>("snippets", rows);
}

// Real (decodable) fMP4 audio the stub returns. Use the LONG (~20s/clip) fixture
// so playback stays ACTIVE through the tap-to-jump sequence — the resume mark is
// written from the highlight loop only WHILE playing, and the short 0.5s clips
// ran out mid-test, making the "re-stage on return" assertion flaky. The
// X-Audio-Duration header is what the gapless engine's inter-paragraph-hold remap
// gate reads (see the hold in audio-engine.ts).
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));

// A paragraph long enough (>~30s estimated) to clear the paragraph-coalescing floor,
// so distinct paragraphs stay distinct clips (the multi-clip queue assertions).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

test.describe("Audio queue player", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("paragraph Play queues a snippet; tap-to-jump, mediaSession, persist across tabs", async ({ page, uid }) => {
    // A snippet with TWO paragraphs → a two-clip queue (replaces the removed
    // "Listen to all"). Status reads "{title} - {n}/2".
    await seed([
      { user_id: uid, title: "Queue Test", body_markdown: `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`, position: 1 },
    ]);

    // Stub every /tts request with the fixture audio — never hit Vertex.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO });
    });

    // Open via the list (client-side) so history has /snippets for the back
    // button + persistence check later.
    await page.goto("/app/snippets");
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

    // Tap a paragraph to jump within the queue, both directions (no prev/next
    // buttons now).
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("2/2");
    await page.getByTestId("seg-0").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("1/2");

    // Leave the passage listening PAST the start so there's a real resume point.
    // Leaving a passage clears the live queue by design (the docked player is
    // scoped to the on-screen passage); what brings the player back on return is
    // resume-staging, which needs a saved sentence beyond (0,0). Land on seg-1
    // and wait until that furthest-played sentence is actually persisted — the
    // mark is written from the highlight loop WHILE playing, so poll it rather
    // than assume the write beat our navigation.
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("2/2");
    const sid = page.url().match(/snippets\/([0-9a-f-]+)/)![1];
    await expect
      .poll(
        () =>
          page.evaluate((id) => {
            try {
              const m = JSON.parse(localStorage.getItem(`playback:last:${id}`) || "null");
              return !!m && (m.seg > 0 || m.sentence > 0);
            } catch {
              return false;
            }
          }, sid),
        { timeout: 20_000 }
      )
      .toBe(true);

    // The docked player is reading-screen only: it HIDES on the Collection and
    // the other tabs (so it can't cover the FAB). Back to the Collection → gone…
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeHidden();
    await page.getByTestId("tab-archive").click();
    await expect(page).toHaveURL(/\/archive$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeHidden();

    // …and re-opening the passage re-stages the docked player from the saved
    // resume point. The staging effect primes a paused queue on mount, so give it
    // the same 20s the other mini-player visibility checks use.
    await page.getByTestId("tab-active").click();
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("Queue Test");
  });
});
