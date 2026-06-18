import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// The active sentence + every seek target derive from the SAME length-weighted
// estimator (sentence-split). The non-negotiable is that tapping a sentence lands
// playback INSIDE that sentence's time window — [start_k, start_{k+1}) where the
// starts are weight-proportional. We recompute that window in-page from the
// rendered spans' text (weights = max(1, trimmed length), matching
// sentenceWeights) and assert the audio element's currentTime falls in it. (The
// proof that this window matches the REAL spoken audio — i.e. the estimator is
// well-calibrated — is the waveform check in scripts/audio-boundaries.mjs, run
// against a real clip; the stub here is silent + has a known duration.)
async function sentenceWindow(page: import("@playwright/test").Page, seg: number, k: number) {
  return page.evaluate(
    ({ seg, k }) => {
      const spans = Array.from(
        document.querySelectorAll(`[data-testid="seg-${seg}"] [data-sentence]`)
      );
      // One span per sentence; collapse any split spans by data-sentence index.
      const byIdx = new Map<number, string>();
      for (const s of spans) {
        const i = Number((s as HTMLElement).dataset.sentence);
        byIdx.set(i, (byIdx.get(i) ?? "") + (s.textContent ?? ""));
      }
      const weights = Array.from(byIdx.keys())
        .sort((a, b) => a - b)
        .map((i) => Math.max(1, (byIdx.get(i) ?? "").trim().length));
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
        count: weights.length,
      };
    },
    { seg, k }
  );
}

test.describe("Sentence-level seek (tap a sentence)", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("tapping a sentence in the PLAYING paragraph seeks into that sentence's window", async ({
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
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // Duration must be known before a seek can land (the trustworthy-length point).
    // Wait until the player has a per-clip duration (≥1 timeupdate), then PAUSE so
    // the seeked position is frozen for a deterministic assertion (the seek itself
    // works regardless of play state).
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    await page.waitForTimeout(400); // let a couple of timeupdates set the player duration
    await page.evaluate(() =>
      (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).pause()
    );

    // Tap the THIRD sentence (index 2). It must land in [start_2, start_3), NOT
    // near the paragraph start.
    await sentences.nth(2).click();
    await expect
      .poll(async () => {
        const w = await sentenceWindow(page, 0, 2);
        return w.cur >= w.start - 0.02 && w.cur < w.end + 0.02;
      }, { timeout: 10_000 })
      .toBe(true);

    // And specifically NOT collapsed toward 0 (the headline bug).
    const w2 = await sentenceWindow(page, 0, 2);
    expect(w2.cur).toBeGreaterThan(w2.dur * 0.2);

    // Tapping the FIRST sentence returns to the paragraph start.
    await sentences.nth(0).click();
    await expect
      .poll(async () => (await sentenceWindow(page, 0, 0)).cur, { timeout: 10_000 })
      .toBeLessThan(0.05);
  });

  test("tapping a sentence in ANOTHER paragraph switches to it and lands on that sentence", async ({
    page,
    uid,
  }) => {
    // Two paragraphs (blank line splits them), each multi-sentence.
    const id = await insert(uid, {
      title: "Two parts",
      body_markdown:
        "The first paragraph opens here. It has a couple of sentences. This is the third line of it.\n\n" +
        "Now the second paragraph begins. It also carries several sentences. Here is its final line.",
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    const p2 = page.locator('[data-testid="seg-1"] [data-sentence]');
    await expect.poll(() => p2.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

    // Start at paragraph 0.
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // Tap the LAST sentence of paragraph 1 (a different paragraph). Choosing the
    // last sentence makes the landing observation stable: once playback lands
    // there it can't advance into a later sentence (there is none) before the
    // assertion reads it.
    const count = await p2.count();
    const lastIdx = count - 1;
    await p2.nth(lastIdx).click();

    // The queue switches to paragraph 1 …
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", {
      timeout: 15_000,
    });
    // … and the spoken/highlighted sentence there is the one we tapped (the last) —
    // i.e. it landed on the tapped sentence, not the paragraph's first line.
    const active = page.locator('[data-testid="seg-1"] [data-active-sentence="true"]');
    await expect
      .poll(async () => Number((await active.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 15_000,
      })
      .toBe(lastIdx);
  });

  test("dragging the scrubber snaps to sentences and previews the dragged sentence (decoupled from the playhead)", async ({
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
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    // PAUSE near the start so the PLAYHEAD stays at sentence 0 — then dragging to a
    // later sentence proves the preview is decoupled from where playback is.
    await page.waitForTimeout(400);
    await page.evaluate(() =>
      (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).pause()
    );

    // The snap time of sentence 2 (weights from the rendered spans × duration),
    // matching sentenceSnapSeconds — what the scrubber should snap to.
    const snap2 = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('[data-testid="seg-0"] [data-sentence]'));
      const byIdx = new Map<number, string>();
      for (const s of spans) {
        const i = Number((s as HTMLElement).dataset.sentence);
        byIdx.set(i, (byIdx.get(i) ?? "") + (s.textContent ?? ""));
      }
      const weights = Array.from(byIdx.keys()).sort((a, b) => a - b).map((i) =>
        Math.max(1, (byIdx.get(i) ?? "").trim().length)
      );
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      let acc = 0;
      const starts = weights.map((w) => {
        const f = acc / total;
        acc += w;
        return f;
      });
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      return starts[2] * a.duration;
    });

    // Drag the range input to ~sentence 2's snap (React-controlled: native value
    // setter + an `input` event). Slightly past the snap so onChange definitely fires.
    await page.evaluate((v) => {
      const input = document.querySelector('[data-testid="mini-seek"]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, String(v + 0.01));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, snap2);

    // The reading view lights up the sentence UNDER THE SCRUBBER (2), even though
    // the playhead is paused back at sentence 0.
    const active = page.locator('[data-testid="seg-0"] [data-active-sentence="true"]');
    await expect
      .poll(async () => Number((await active.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 8_000,
      })
      .toBe(2);
  });

  test("a NOT-READY tap pins the highlight + shows 'rendering', then lands when ready (newest tap wins)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Two parts",
      body_markdown:
        "The first paragraph opens here. It has a couple of sentences. This is the third line of it.\n\n" +
        "Now the second paragraph begins. It also carries several sentences. Here is its final line.",
      position: 1,
    });

    // seg-0 serves instantly; seg-1 is DELAYED so tapping it hits the not-ready
    // path (CI's instant stub otherwise never exercises the rendering flow).
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      const isSeg1 = /[?&]seg=1(&|$)/.test(r.request().url());
      if (isSeg1) await new Promise((res) => setTimeout(res, 1200));
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    const p2 = page.locator('[data-testid="seg-1"] [data-sentence]');
    await expect.poll(() => p2.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // Tap the FIRST sentence of the not-yet-ready paragraph 1.
    await p2.nth(0).click();

    // HONEST WAIT: the "rendering" indicator shows AND the highlight is pinned to
    // the tapped sentence IMMEDIATELY (before its audio is ready).
    await expect(page.getByTestId("seek-rendering")).toBeVisible({ timeout: 5_000 });
    const activeP2 = page.locator('[data-testid="seg-1"] [data-active-sentence="true"]');
    await expect
      .poll(async () => Number((await activeP2.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 5_000,
      })
      .toBe(0);

    // NEWEST TAP WINS: tapping the LAST sentence while still rendering moves the
    // pin there (a single pending slot — the older tap is discarded).
    const lastIdx = (await p2.count()) - 1;
    await p2.nth(lastIdx).click();
    await expect
      .poll(async () => Number((await activeP2.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 5_000,
      })
      .toBe(lastIdx);

    // RESOLVES: once the clip is ready the indicator clears and playback lands on
    // the last-tapped sentence (stable: it's the final sentence).
    await expect(page.getByTestId("seek-rendering")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true");
    await expect
      .poll(async () => Number((await activeP2.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 10_000,
      })
      .toBe(lastIdx);
  });

  test("once the clip length is final, the seeker enables and shows sentence markers", async ({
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
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });

    // Once the length is final, the scrub leaves its loading state and the seeker
    // is enabled with one black marker per sentence start.
    await expect(page.getByTestId("scrub")).not.toHaveAttribute("data-loading", "true", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("mini-seek")).toBeEnabled();
    await expect.poll(() => page.locator('[data-testid="scrub"] .scrub-marker').count()).toBeGreaterThanOrEqual(4);
  });

  test("player shows a LOADING state (disabled play + breathing bars) until ready", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Two parts",
      body_markdown:
        "The first paragraph opens here. It has a couple of sentences. This is the third line of it.\n\n" +
        "Now the second paragraph begins. It also carries several sentences. Here is its final line.",
      position: 1,
    });
    // Delay seg-1 so the not-ready/loading window is observable.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      if (/[?&]seg=1(&|$)/.test(r.request().url())) await new Promise((res) => setTimeout(res, 1500));
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/snippets/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true", { timeout: 20_000 });

    // Tap a sentence in the DELAYED paragraph → the player enters loading: the play
    // button is disabled + busy, the scrub bar is in its loading state.
    await page.locator('[data-testid="seg-1"] [data-sentence]').first().click();
    await expect(page.getByTestId("scrub")).toHaveAttribute("data-loading", "true", { timeout: 5_000 });
    await expect(page.getByTestId("mini-play")).toBeDisabled();
    await expect(page.getByTestId("mini-play")).toHaveAttribute("aria-busy", "true");

    // …and recovers: once it resolves, the loading state clears and the seeker re-enables.
    await expect(page.getByTestId("scrub")).not.toHaveAttribute("data-loading", "true", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("mini-play")).toBeEnabled();
  });
});
