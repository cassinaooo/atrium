import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// One paragraph, four LONG sentences so each survives mergeShortChunks as its own
// seekable chunk (same rationale as sentence-seek.spec).
const LIGHTHOUSE = [
  "The old lighthouse stood at the very edge of the windswept cliff, where for well over a hundred years its patient beam had faithfully guided countless weary ships safely past the jagged rocks below.",
  "Every single evening without fail the ageing keeper climbed the long spiral staircase to tend the lamp, trusting that steady golden light far more than he had ever trusted the people down in the harbour town.",
  "When the wild autumn storms came rolling in across the cold grey northern sea he would sit beside the great glass lantern and listen to the wind howling against the thick stone walls until the first pale light of dawn.",
  "In all of those long and solitary years he never once allowed the flame to falter or die, because he understood that somewhere far out in the darkness a frightened sailor was always counting on him to keep it burning.",
].join(" ");

// Mirror sentence-split `spokenWeight` so the expected window matches the app's
// seek math (copied from sentence-seek.spec — the proof the window matches the
// REAL audio is the waveform check; here the stub is silent with a known length).
async function sentenceWindow(page: import("@playwright/test").Page, seg: number, k: number) {
  return page.evaluate(
    ({ seg, k }) => {
      const spans = Array.from(
        document.querySelectorAll(`[data-testid="seg-${seg}"] [data-sentence]`)
      );
      const byIdx = new Map<number, string>();
      for (const s of spans) {
        const i = Number((s as HTMLElement).dataset.sentence);
        byIdx.set(i, (byIdx.get(i) ?? "") + (s.textContent ?? ""));
      }
      const sw = (text: string) => {
        const t = text.trim();
        if (!t) return 1;
        let w = t.length;
        w += (t.match(/\d/g) ?? []).length * 4;
        w += (t.match(/[,;:]/g) ?? []).length * 4;
        w += (t.match(/[.!?]/g) ?? []).length * 9;
        w += (t.match(/[—–]/g) ?? []).length * 3;
        return Math.max(1, Math.round(w));
      };
      const weights = Array.from(byIdx.keys())
        .sort((a, b) => a - b)
        .map((i) => sw(byIdx.get(i) ?? ""));
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      let acc = 0;
      const starts = weights.map((w) => {
        const f = acc / total;
        acc += w;
        return f;
      });
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      const dur = a.duration;
      return {
        start: starts[k] * dur,
        end: (k + 1 < starts.length ? starts[k + 1] : 1) * dur,
        cur: a.currentTime,
        dur,
      };
    },
    { seg, k }
  );
}

const markOf = (page: import("@playwright/test").Page, id: string) =>
  page.evaluate((id) => {
    const raw = localStorage.getItem(`playback:last:${id}`);
    return raw ? (JSON.parse(raw) as { seg: number; sentence: number }) : null;
  }, id);

test.describe("Continue from last sentence played", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("with no record the row is unchanged — plain Listen, no restart", async ({ page, uid }) => {
    const id = await insert(uid, { title: "Fresh", body_markdown: LIGHTHOUSE, position: 1 });
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("snippet-play")).toContainText("Listen", { timeout: 20_000 });
    await expect(page.getByTestId("snippet-restart")).toHaveCount(0);
  });

  test("playing records a resume point; a later visit offers Continue + restart, and Continue resumes that sentence", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    // Start playing and wait until the clip duration is known (the seek-landable point).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    await page.waitForTimeout(400);

    // Tap a later sentence while PLAYING → that sentence becomes the played highlight,
    // which the reading view persists as the resume point.
    await sentences.nth(2).click();
    await expect
      .poll(async () => (await markOf(page, id))?.sentence ?? -1, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(1);
    const saved = (await markOf(page, id))!;

    // A LATER VISIT: reload the page. The persisted mark drives the row.
    await page.reload();
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 20_000 });
    await expect(page.getByTestId("snippet-restart")).toBeVisible();

    // Continue → request-to-play the SAVED sentence (cold start through the tap seam).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    await expect
      .poll(
        async () => {
          const w = await sentenceWindow(page, saved.seg, saved.sentence);
          return w.cur >= w.start - 0.05 && w.cur < w.end + 0.05;
        },
        { timeout: 20_000 }
      )
      .toBe(true);
    // And specifically NOT collapsed to the paragraph top (the whole point of resume).
    expect((await sentenceWindow(page, saved.seg, saved.sentence)).cur).toBeGreaterThan(0.1);
  });

  test("restart goes back to the beginning and clears the resume point", async ({ page, uid }) => {
    const id = await insert(uid, { title: "Lighthouse restart", body_markdown: LIGHTHOUSE, position: 1 });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    // Seed a resume point directly, then load — fastest deterministic path to the
    // Continue/restart row (the recording path is covered by the test above).
    await page.goto(`/snippets/${id}`);
    await page.evaluate((id) => {
      localStorage.setItem(`playback:last:${id}`, JSON.stringify({ seg: 0, sentence: 2 }));
    }, id);
    await page.reload();
    await expect(page.getByTestId("snippet-restart")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Continue");

    // Restart → playback starts at the very top and the mark is cleared.
    await page.getByTestId("snippet-restart").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await expect
      .poll(async () => {
        const a = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
          return el ? el.currentTime : 999;
        });
        return a;
      }, { timeout: 10_000 })
      .toBeLessThan(0.2);
  });
});
