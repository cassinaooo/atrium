import { test, expect, supaInsert, pace } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// One paragraph, four LONG sentences so each survives mergeShortChunks as its own
// seekable chunk (same rationale as sentence-seek.spec). Single paragraph keeps
// the gapless timeline == the per-clip timeline, so the audio element's
// currentTime maps directly to the sentence window below.
const LIGHTHOUSE = [
  "The old lighthouse stood at the very edge of the windswept cliff, where for well over a hundred years its patient beam had faithfully guided countless weary ships safely past the jagged rocks below.",
  "Every single evening without fail the ageing keeper climbed the long spiral staircase to tend the lamp, trusting that steady golden light far more than he had ever trusted the people down in the harbour town.",
  "When the wild autumn storms came rolling in across the cold grey northern sea he would sit beside the great glass lantern and listen to the wind howling against the thick stone walls until the first pale light of dawn.",
  "In all of those long and solitary years he never once allowed the flame to falter or die, because he understood that somewhere far out in the darkness a frightened sailor was always counting on him to keep it burning.",
].join(" ");

async function stubTts(page: import("@playwright/test").Page) {
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
    await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
  });
}

// Mirror sentence-split `spokenWeight` so the expected window matches the app's
// seek math (copied from sentence-seek.spec; the stub is silent w/ a known length).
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
        paused: a.paused,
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

// A tall multi-paragraph passage so a resume point in a later paragraph sits well
// below the fold — staging it must NOT scroll the view to it on first render.
const TALL = [0, 1, 2, 3]
  .map(
    (p) =>
      `Paragraph ${p + 1} opens with a long sentence that comfortably clears the minimum chunk length so the reader keeps it as its own seekable segment without coalescing it away. ` +
      `It continues with a second roomy sentence, full of clauses and commas, padding the paragraph's height so the document scrolls and later paragraphs start far below the top of the screen. ` +
      `It closes with a third generous sentence so this block occupies a tall slice of the page on its own before the next paragraph begins.`
  )
  .join("\n\n");

const segTop = (page: import("@playwright/test").Page, seg: number) =>
  page.evaluate((seg) => {
    const el = document.querySelector(`[data-testid="seg-${seg}"]`);
    return el ? el.getBoundingClientRect().top : NaN;
  }, seg);

const setMark = (page: import("@playwright/test").Page, id: string, seg: number, sentence: number) =>
  page.evaluate(
    ({ id, seg, sentence }) =>
      localStorage.setItem(`playback:last:${id}`, JSON.stringify({ seg, sentence })),
    { id, seg, sentence }
  );

test.describe("Continue from last sentence played", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    // Short beat + 3× clips: resume marks are written from the highlight loop
    // WHILE PLAYING the 20s fixture, so faster playback reaches them sooner.
    await pace(context, { speed: 3 });
  });

  test("no record → plain Listen, no restart, no docked player", async ({ page, uid }) => {
    const id = await insert(uid, { title: "Fresh", body_markdown: LIGHTHOUSE, position: 1 });
    await stubTts(page);
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("snippet-play")).toContainText("Listen", { timeout: 20_000 });
    await expect(page.getByTestId("snippet-restart")).toHaveCount(0);
    // First render of a fresh passage shows NO docked player.
    await expect(page.getByTestId("mini-player")).toHaveCount(0);
  });

  test("playing records a resume point; reopening STAGES the docked player paused at that sentence, and Continue plays it", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });
    // LONG fixture so playback is observable through the SR lead-in beat (the 0.5s
    // clip would end before we could watch Continue resume from the paragraph start).
    const LONG = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: LONG });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    // Playback starts only after the SR lead-in beat — wait for it before tapping.
    await expect.poll(async () => (await sentenceWindow(page, 0, 0)).paused, { timeout: 20_000 }).toBe(false);
    await page.waitForTimeout(400);

    // Tap a later sentence while playing → recorded as the resume point.
    await sentences.nth(2).click({ delay: 40 });
    await expect
      .poll(async () => (await markOf(page, id))?.sentence ?? -1, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(1);
    const saved = (await markOf(page, id))!;

    // REOPEN the passage. It should STAGE the docked player — visible, PAUSED,
    // and positioned at the saved sentence — without pressing anything.
    await page.reload();
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 20_000 });
    await expect(page.getByTestId("snippet-restart")).toBeVisible();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });

    // Staged paused at the saved sentence (not the top, and not playing).
    await expect
      .poll(
        async () => {
          const w = await sentenceWindow(page, saved.seg, saved.sentence);
          return w.paused && w.cur >= w.start - 0.05 && w.cur < w.end + 0.05;
        },
        { timeout: 20_000 }
      )
      .toBe(true);

    // This test observes the REAL lead-in beat below — turn the pace cookie OFF
    // for the next document load (a later init script wins; see test-pace.ts).
    await page.context().addInitScript(() => {
      document.cookie = "test-pace=0;path=/";
    });
    await page.reload();
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 20_000 });

    // Continue → resumes at the START of the saved PARAGRAPH (owner's call:
    // paragraph-level resume) after the SR lead-in beat. It stays SILENT (paused)
    // through the beat so a screen reader can announce the paragraph, then plays
    // from the paragraph's first sentence.
    await page.getByTestId("snippet-play").click();
    await page.waitForTimeout(600); // inside the ~1s lead-in
    expect((await sentenceWindow(page, saved.seg, 0)).paused).toBe(true); // still silent
    await expect
      .poll(async () => {
        const w = await sentenceWindow(page, saved.seg, 0);
        return !w.paused && w.cur < w.end + 0.2; // playing within the paragraph's first sentence
      }, { timeout: 20_000 })
      .toBe(true);
  });

  test("Continue holds the narration silent for a lead-in beat (a screen reader announces the paragraph before playback starts)", async ({ page, uid, context }) => {
    // This test asserts the REAL beat timing (silent ≥600ms, waited ≥900ms) —
    // override the file-level pace cookie OFF before the page loads.
    await context.addInitScript(() => {
      document.cookie = "test-pace=0;path=/";
    });
    const id = await insert(uid, { title: "Lighthouse leadin", body_markdown: LIGHTHOUSE, position: 1 });
    await stubTts(page);
    // Long fixture so the clip stays PLAYING once it starts (a 0.5s clip would END
    // and false-read paused=true).
    const LONG = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: LONG });
    });
    await page.goto(`/app/passages/${id}`);
    await setMark(page, id, 0, 2);
    await page.reload();
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 20_000 });

    const isPlaying = () =>
      page.evaluate(() => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
        return !!a && !a.paused && !a.ended;
      });

    // Continue moves focus to the paragraph — a screen reader announces it. The
    // narration must NOT start immediately (it would speak over that); it stays
    // SILENT (element paused) through the ~1s lead-in beat, then begins.
    const t0 = Date.now();
    await page.getByTestId("snippet-play").click();
    await page.waitForTimeout(600); // comfortably inside the lead-in
    expect(await isPlaying()).toBe(false); // still silent — the announcement's window
    await expect.poll(isPlaying, { timeout: 20_000 }).toBe(true); // then it plays
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900); // it waited out the lead-in
  });

  test("restart goes back to the beginning and clears the resume point", async ({ page, uid }) => {
    const id = await insert(uid, { title: "Lighthouse restart", body_markdown: LIGHTHOUSE, position: 1 });
    await stubTts(page);
    // Override (Playwright routes are LIFO) with the LONG fixture: the 0.512s
    // clip gave a ~200ms window to observe currentTime<0.2 before the clip
    // ENDED and parked at 0.512 — a long-known flake that CI's slower boxes
    // finally failed three times in a row. A 20s clip makes the observation
    // window effectively unbounded without touching the assertion.
    const LONG = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: LONG });
    });

    await page.goto(`/app/passages/${id}`);
    await setMark(page, id, 0, 2);
    await page.reload();
    await expect(page.getByTestId("snippet-restart")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Continue");

    // Restart → playback returns to the very top (it then replays from there, so the
    // saved key re-accumulates; the meaningful invariant is the jump back to clip start).
    // Track the MINIMUM currentTime seen from here on (timeupdate + seeked): the
    // playhead is a MOVING target once the restart plays, so polling its live value
    // races the sampling cadence — on a slow CI box the first sample landed after
    // 0.2s and the poll could then never succeed (the value only grows).
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      const w = window as unknown as { __minT: number };
      w.__minT = el.currentTime;
      const track = () => {
        w.__minT = Math.min(w.__minT, el.currentTime);
      };
      el.addEventListener("timeupdate", track);
      el.addEventListener("seeked", track);
    });
    await page.getByTestId("snippet-restart").click();
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __minT: number }).__minT), { timeout: 10_000 })
      .toBeLessThan(0.2);
  });

  test("staging does NOT scroll the reading view on first render (it follows once playing)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Tall", body_markdown: TALL, position: 1 });
    // COLD synth: delay the audio so the clip's length isn't known for a while. The
    // staged paragraph becomes the active segment immediately (on prime), so the
    // suppression must engage at prime time — NOT only once durationFinal lands.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await new Promise((res) => setTimeout(res, 2500));
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    // This test asserts a fixed 120px follow-scroll DELTA, which is inherently
    // font-size-dependent: seg-3 is the last paragraph, so the follow-scroll clamps
    // at the document's max scroll, and a shorter document (smaller reading size)
    // can't pull it as far up. Pin the reading size to Large (18px) — the geometry
    // this threshold was calibrated against — so the on-device default (Medium/16px,
    // Settings → Display) doesn't change the measured delta. See project-display-font-size.
    await page.addInitScript(() => localStorage.setItem("reader.font-size", "large"));

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-3")).toBeVisible({ timeout: 20_000 });

    // Resume in the LAST paragraph (well below the fold), then reopen → staged.
    await setMark(page, id, 3, 1);
    await page.reload();
    await expect(page.getByTestId("snippet-play")).toContainText("Continue", { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });

    // While the audio is still cold (no durationFinal yet), the view must NOT have
    // been yanked to the resume paragraph: seg-3 stays far below the fold. (1.2s <
    // the 2.5s TTS delay, so we're squarely inside the cold-synth window.)
    await page.waitForTimeout(1200);
    const topBefore = await segTop(page, 3);
    expect(topBefore).toBeGreaterThan(500);

    // Continue → playback re-engages the follow scroll, bringing seg-3 up.
    await page.getByTestId("snippet-play").click();
    await expect.poll(() => segTop(page, 3), { timeout: 20_000 }).toBeLessThan(topBefore - 120);
  });

  test("the docked player does NOT bleed across passages", async ({ page, uid }) => {
    const a = await insert(uid, { title: "Passage A", body_markdown: LIGHTHOUSE, position: 1 });
    const b = await insert(uid, { title: "Passage B", body_markdown: LIGHTHOUSE, position: 2 });
    await stubTts(page);

    // Play A.
    await page.goto(`/app/passages/${a}`);
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });

    // Navigate to fresh B (no resume point): A's player must NOT show here.
    await page.goto(`/app/passages/${b}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("snippet-play")).toContainText("Listen");
    await expect(page.getByTestId("mini-player")).toHaveCount(0);
  });
});

// A multi-minute passage (12 equal paragraphs) so a mid-passage resume mark maps
// to a whole minute of progress that is strictly less than the total — enough
// resolution to see "{x}/{n} min listen" differ from "{n} min listen".
const LONG_PASSAGE = Array(12)
  .fill(
    "The old keeper climbed the long spiral staircase every single evening as the sun sank slowly below the far horizon and the cold grey sea went dark and still. " +
      "He had faithfully tended this one solitary light for well over forty long years, and the steady rhythm of the nightly ritual now lived deep within his weathered bones. " +
      "Each deliberate and careful step upward was a small and stubborn prayer that he quietly offered up against the vast and patient darkness forever pressing in from the water."
  )
  .join("\n\n");

test.describe("Listen progress label ({x}/{n} min listen)", () => {
  test("an unstarted passage shows the plain total on the card AND in the reading view", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Unstarted",
      body_markdown: LONG_PASSAGE,
      position: 1,
      collection_position: 1,
      archival_status: "active",
    });
    await stubTts(page);

    await page.goto("/app");
    const meta = page.getByTestId("card-meta-text").first();
    await expect(meta).toBeVisible({ timeout: 20_000 });
    // Plain "{n} min listen" — no progress fraction (no slash) before any playback.
    await expect(meta).toHaveText(/^\d+ min listen$/);

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("read-listen")).toHaveText(/^\d+ min listen$/, { timeout: 20_000 });
  });

  test("a mid-passage resume mark shows {x}/{n} with x < n on the card AND in the reading view", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Halfway",
      body_markdown: LONG_PASSAGE,
      position: 1,
      collection_position: 1,
      archival_status: "active",
    });
    await stubTts(page);

    // Seed the per-device resume mark at a middle paragraph, then reload so the
    // card/reader read it on mount.
    await page.goto("/app");
    await expect(page.getByTestId("card-meta-text").first()).toBeVisible({ timeout: 20_000 });
    await setMark(page, id, 5, 0);
    await page.reload();

    const meta = page.getByTestId("card-meta-text").first();
    await expect(meta).toHaveText(/^\d+\/\d+ min listen$/, { timeout: 20_000 });
    const parsed = await meta.evaluate((el) => {
      const m = (el.textContent ?? "").match(/^(\d+)\/(\d+) min listen$/);
      return m ? { x: Number(m[1]), n: Number(m[2]) } : null;
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.x).toBeGreaterThanOrEqual(1);
    expect(parsed!.x).toBeLessThan(parsed!.n); // in progress, not finished

    // Reading view mirrors the same fraction.
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("read-listen")).toHaveText(
      new RegExp(`^${parsed!.x}/${parsed!.n} min listen$`),
      { timeout: 20_000 }
    );
  });

  test("a finished passage shows {n}/{n} min listen", async ({ page, uid }) => {
    const id = await insert(uid, {
      title: "Finished",
      body_markdown: LONG_PASSAGE,
      position: 1,
      collection_position: 1,
      archival_status: "active",
    });
    await stubTts(page);

    await page.goto("/app");
    await expect(page.getByTestId("card-meta-text").first()).toBeVisible({ timeout: 20_000 });
    // A mark past the end (content fully heard) reads as done.
    await setMark(page, id, 999, 0);
    await page.reload();

    const parsed = await page.getByTestId("card-meta-text").first().evaluate((el) => {
      const m = (el.textContent ?? "").match(/^(\d+)\/(\d+) min listen$/);
      return m ? { x: Number(m[1]), n: Number(m[2]) } : null;
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.x).toBe(parsed!.n);
  });
});
