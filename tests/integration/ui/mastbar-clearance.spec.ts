import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// The masthead paints a soft fade (`.masthead::after`) BELOW its box; the auto-scrolled
// highlighted sentence must clear that fade — not just the box — by ~5px, at all
// viewport sizes. Under prefers-reduced-motion the follow-scroll snaps the active
// sentence INSTANTLY to its anchor target (no easing), so every sampled frame sits
// EXACTLY at the anchor — a deterministic read of where the auto-scroll lands.
const CLEARANCE_PX = 5;

test.describe("Mastbar auto-scroll clearance", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("the auto-scrolled highlighted sentence clears the masthead + its gradient", async ({
    page,
    uid,
  }) => {
    // Snap-to-anchor (no easing) so the sampled position is deterministic: the active
    // sentence sits EXACTLY at the anchor target on every frame, not mid-glide.
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Many paragraphs so there's ample content BELOW a mid-doc sentence for the
    // follow-scroll to bring it up to the anchor. Each paragraph is long (two full
    // sentences) so it survives as its own playback chunk / track.
    const para = (n: number) =>
      `Paragraph number ${n} opens here with a long and clearly separated first sentence that runs well past the short chunk floor so it stays a chunk of its own. ` +
      `It then carries on with a second substantial sentence about the windswept cliff, the patient beam, and the weary ships passing the jagged rocks in the dark below.`;
    const id = await insert(uid, {
      title: "Clearance",
      body_markdown: Array.from({ length: 16 }, (_, i) => para(i + 1)).join("\n\n"),
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/snippets/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => page.locator('[data-testid="seg-0"] [data-sentence]').count(), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
    });

    // As playback advances, each newly-spoken sentence snaps to the anchor (instant,
    // under reduced motion). Sample DENSELY across the playthrough and, for the middle
    // paragraphs (2..10 — enough content ABOVE to scroll them up to the anchor AND below
    // that they aren't clamped by end-of-document), record the smallest fade-clearance we
    // ever see. With snap-to-anchor there is no easing slack, so that minimum IS the anchor.
    let minClearance = Infinity;
    let samples = 0;
    for (let i = 0; i < 160; i++) {
      const s = await page.evaluate(() => {
        const mast = document.querySelector(".masthead");
        const act = document.querySelector('[data-active-sentence="true"]');
        if (!mast || !act) return null;
        const segEl = act.closest('[data-testid^="seg-"]');
        const segIdx = Number(segEl?.getAttribute("data-testid")?.slice("seg-".length) ?? "-1");
        const afterH = parseFloat(getComputedStyle(mast, "::after").height) || 0;
        const gradientBottom = mast.getBoundingClientRect().bottom + afterH;
        const top = act.getBoundingClientRect().top;
        // A middle paragraph snapped up into the anchor band (excludes paragraph 0/1,
        // whose natural top can sit at scrollTop=0, and the end paragraphs, clamped lower).
        const anchored = segIdx >= 2 && segIdx <= 10 && top > 0 && top < gradientBottom + 15;
        return { anchored, clearance: top - gradientBottom };
      });
      if (s?.anchored) {
        minClearance = Math.min(minClearance, s.clearance);
        samples++;
      }
      await page.waitForTimeout(45);
    }

    expect(samples, "no anchored highlight samples were captured").toBeGreaterThan(3);
    // Before the fix the anchor lands ~1px INSIDE the fade (clearance ≈ -1); after,
    // it clears the fade by ~5px (snap-to-anchor, so no easing slack).
    expect(minClearance).toBeGreaterThanOrEqual(CLEARANCE_PX - 0.5);
  });
});
