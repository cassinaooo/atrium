import { test, expect, supaInsert, pace } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// The reading view MERGES sentences below a ~3s estimated-speech floor into
// a neighbour (sentence-split `mergeShortChunks`), so a seekable "sentence" is
// never a tiny target. These fixtures use LONG sentences (each well over the
// floor) so every one survives as its own chunk — keeping the per-sentence
// seek/highlight/marker assertions meaningful. (Short-sentence prose would collapse
// to a single chunk; that case is covered by the unit tests + the single-chunk
// no-markers behaviour.)
const LIGHTHOUSE = [
  "The old lighthouse stood at the very edge of the windswept cliff, where for well over a hundred years its patient beam had faithfully guided countless weary ships safely past the jagged rocks below.",
  "Every single evening without fail the ageing keeper climbed the long spiral staircase to tend the lamp, trusting that steady golden light far more than he had ever trusted the people down in the harbour town.",
  "When the wild autumn storms came rolling in across the cold grey northern sea he would sit beside the great glass lantern and listen to the wind howling against the thick stone walls until the first pale light of dawn.",
  "In all of those long and solitary years he never once allowed the flame to falter or die, because he understood that somewhere far out in the darkness a frightened sailor was always counting on him to keep it burning.",
].join(" ");
const TWO_PARTS =
  [
    "The first long paragraph opens here with a sentence that deliberately runs on for quite a while so that it comfortably clears the minimum chunk length the reader now enforces on every passage.",
    "It then continues with a second substantial sentence, full of clauses and commas, describing the slow and unhurried rhythm of a quiet afternoon spent reading beside a tall and sunlit window.",
    "Finally the paragraph closes with a third generous sentence that wraps up the opening scene and gently hands the narrative over to whatever the following paragraph has prepared to say next.",
  ].join(" ") +
  "\n\n" +
  [
    "Now the second paragraph begins in earnest, picking up the thread with another lengthy sentence whose only real job here is to be long enough to remain its own distinct chunk after segmentation.",
    "It carries on with a further roomy sentence, piling on plenty of detail about the characters and their surroundings so that the estimated spoken duration sits comfortably above the minimum chunk floor.",
    "And here at last is its final sentence, deliberately placed at the very end so that a tap on the closing line lands somewhere unmistakably far from the paragraph's beginning.",
  ].join(" ");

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
      // Mirror sentence-split `spokenWeight` (NOT raw char length) so the expected
      // window matches the app's seek math — digits/pauses add spoken weight.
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
        count: weights.length,
      };
    },
    { seg, k }
  );
}

test.describe("Sentence-level seek (tap a sentence)", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context); // short beat; no speed — 0.5s fixture (see pace() docs)
  });

  test("tapping a sentence in the PLAYING paragraph seeks into that sentence's window", async ({
    page,
    uid,
  }) => {
    // One paragraph, four clearly-separated sentences.
    const id = await insert(uid, {
      title: "Lighthouse",
      body_markdown: LIGHTHOUSE,
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // Duration must be known before a seek can land (the trustworthy-length point).
    // Wait until the player has a per-clip duration (≥1 timeupdate) AND playback has
    // actually started (!a.paused), then PAUSE so the seeked position is frozen for a
    // deterministic assertion (the seek itself works regardless of play state). The
    // !a.paused guard matters because the SR lead-in beat (#201, ~1s) resumes the
    // element on its own; freezing on duration alone races that timer, which then
    // resumes playback after our pause and drifts currentTime out of the tapped window.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
    });
    await page.waitForTimeout(400); // let a couple of timeupdates set the player duration
    await page.evaluate(() =>
      (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).pause()
    );

    // Tap the THIRD sentence (index 2). It must land in [start_2, start_3), NOT
    // near the paragraph start.
    // delay:40 = human mouse press — instant clicks are classified as AT (toggle,
    // not seek) since the on-device round; see src/lib/sr-reading.ts isRealPointer.
    await sentences.nth(2).click({ delay: 40 });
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
    await sentences.nth(0).click({ delay: 40 });
    await expect
      .poll(async () => (await sentenceWindow(page, 0, 0)).cur, { timeout: 10_000 })
      .toBeLessThan(0.05);
  });

  test("tapping the GAP beside a sentence (line-end / padding) lands on THAT sentence, not the top", async ({
    page,
    uid,
  }) => {
    // Regression: a tap that misses every <span data-sentence> — the seg div's 8px
    // padding, line-end whitespace, an inter-sentence gap — used to make e.target the
    // block element and collapse to sentence 0, seeking to the paragraph TOP ("tapped
    // paragraph 21, started from the top"). sentenceOf now resolves the nearest span
    // by caret/geometry, so a gap tap lands on the sentence it sits beside.
    const id = await insert(uid, {
      title: "Lighthouse gap",
      body_markdown: LIGHTHOUSE,
      position: 1,
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      // Guard on !a.paused (the #201 SR lead-in beat, ~1s, self-resumes the element
      // and would advance the active sentence off a later paused window).
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
    });
    await page.waitForTimeout(400);
    await page.evaluate(() =>
      (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).pause()
    );

    // A point in the seg's LEFT PADDING (left of all text) at the vertical band of a
    // MIDDLE line of sentence 2 (index 1) — a full-width line owned entirely by that
    // sentence, so the point is on no span but unambiguously beside sentence 2.
    const pt = await page.evaluate(() => {
      const seg = document.querySelector('[data-testid="seg-0"]') as HTMLElement;
      const span = seg.querySelector('[data-sentence="1"]') as HTMLElement;
      const rects = Array.from(span.getClientRects());
      const mid = rects[Math.floor(rects.length / 2)] ?? rects[0];
      const segBox = seg.getBoundingClientRect();
      return { x: segBox.left + 2, y: mid.top + mid.height / 2, lines: rects.length };
    });
    expect(pt.lines).toBeGreaterThanOrEqual(2); // sentence wraps, so a middle line exists

    // delay = human press duration (the AT-vs-pointer discriminator; see sr-reading.ts)
    await page.mouse.click(pt.x, pt.y, { delay: 40 });

    // It lands inside sentence 1's window, and is NOT collapsed toward the top.
    await expect
      .poll(async () => {
        const w = await sentenceWindow(page, 0, 1);
        return w.cur >= w.start - 0.02 && w.cur < w.end + 0.02;
      }, { timeout: 10_000 })
      .toBe(true);
    const w1 = await sentenceWindow(page, 0, 1);
    expect(w1.cur).toBeGreaterThan(w1.dur * 0.05);
  });

  test("tapping a sentence in ANOTHER paragraph switches to it and lands on that sentence", async ({
    page,
    uid,
  }) => {
    // Two paragraphs (blank line splits them), each multi-sentence.
    const id = await insert(uid, {
      title: "Two parts",
      body_markdown: TWO_PARTS,
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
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
    await p2.nth(lastIdx).click({ delay: 40 });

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
      body_markdown: LIGHTHOUSE,
      position: 1,
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    const sentences = page.locator('[data-testid="seg-0"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      // Guard on !a.paused (the #201 SR lead-in beat, ~1s, self-resumes the element
      // and would advance the active sentence off a later paused window).
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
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
      const weights = Array.from(byIdx.keys()).sort((a, b) => a - b).map((i) =>
        sw(byIdx.get(i) ?? "")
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

    // Begin a REAL gesture: pointerdown (→ scrubStart → seeking=true) so the
    // drag-preview override is honoured — it only applies while a scrub is active
    // (a leftover preview after the gesture ends must not pin the highlight). Then
    // drag the range input to ~sentence 2's snap (React-controlled: native value
    // setter + an `input` event). Slightly past the snap so onChange definitely fires.
    // scrubStart no-ops until the sentence snaps are published — wait for the markers.
    await expect
      .poll(() => page.locator('[data-testid="scrub"] .scrub-marker').count(), { timeout: 20_000 })
      .toBeGreaterThanOrEqual(4);
    const seeker = page.locator('[data-testid="mini-seek"]');
    await seeker.dispatchEvent("pointerdown");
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

  test("releasing the scrubber plays from the previewed sentence (not the old position)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.locator('[data-testid="seg-0"] [data-sentence]').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    // Wait for a trustworthy length AND the published snaps (markers) so the scrubber
    // gesture has sentence stops to snap to.
    await expect.poll(() => page.locator('[data-testid="scrub"] .scrub-marker').count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
    const start2 = (await sentenceWindow(page, 0, 2)).start;

    // Full gesture: pointerdown (grab → pause), drag to sentence 2's snap, pointerup
    // (release → play from there). Driven via real pointer events + the native value
    // setter so React's onPointerDown/onChange/onPointerUp all fire.
    const seeker = page.locator('[data-testid="mini-seek"]');
    await seeker.dispatchEvent("pointerdown");
    await page.evaluate((v) => {
      const input = document.querySelector('[data-testid="mini-seek"]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, String(v + 0.01));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, start2);
    await seeker.dispatchEvent("pointerup");

    // It seeked to (at least) sentence 2 and is PLAYING — never snapped back to the
    // old position (~0). currentTime only climbs from the seek target, so a lower
    // bound is stable on the tiny fixture.
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
          return { cur: a.currentTime, paused: a.paused };
        }),
        { timeout: 8_000 }
      )
      .toMatchObject({ paused: false });
    const cur = await page.evaluate(() => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime);
    expect(cur).toBeGreaterThan(start2 - 0.05);
  });

  test("a NOT-READY tap pins the highlight + shows 'rendering', then lands when ready (newest tap wins)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Two parts",
      body_markdown: TWO_PARTS,
      position: 1,
    });

    // seg-0 serves instantly; seg-1 is GATED on a promise the test releases — so
    // the not-ready/rendering window is DETERMINISTIC (a fixed delay races CI
    // startup: under load the pre-tap setup outran a 1.2s timer, so seg-1 was
    // already ready and the rendering path never fired).
    let releaseSeg1: () => void = () => {};
    const seg1Gate = new Promise<void>((res) => (releaseSeg1 = res));
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      if (/[?&]seg=1(&|$)/.test(r.request().url())) await seg1Gate;
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    const p2 = page.locator('[data-testid="seg-1"] [data-sentence]');
    await expect.poll(() => p2.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");

    // Tap the FIRST sentence of the not-yet-ready paragraph 1.
    await p2.nth(0).click({ delay: 40 });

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
    await p2.nth(lastIdx).click({ delay: 40 });
    await expect
      .poll(async () => Number((await activeP2.first().getAttribute("data-sentence")) ?? "-1"), {
        timeout: 5_000,
      })
      .toBe(lastIdx);

    // RESOLVES: now let seg-1 finish loading; the indicator clears and playback
    // lands on the last-tapped sentence (stable: it's the final sentence).
    releaseSeg1();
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
      body_markdown: LIGHTHOUSE,
      position: 1,
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/app/passages/${id}`);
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
      body_markdown: TWO_PARTS,
      position: 1,
    });
    // GATE seg-1 on a promise the test releases, so the loading window is
    // deterministic (a fixed delay races CI startup under load — see the
    // newest-tap-wins test).
    let releaseSeg1: () => void = () => {};
    const seg1Gate = new Promise<void>((res) => (releaseSeg1 = res));
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      if (/[?&]seg=1(&|$)/.test(r.request().url())) await seg1Gate;
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true", { timeout: 20_000 });

    // Tap a sentence in the DELAYED paragraph → the player enters loading: the play
    // button is disabled + busy, the scrub bar is in its loading state.
    await page.locator('[data-testid="seg-1"] [data-sentence]').first().click({ delay: 40 });
    await expect(page.getByTestId("scrub")).toHaveAttribute("data-loading", "true", { timeout: 5_000 });
    await expect(page.getByTestId("mini-play")).toBeDisabled();
    await expect(page.getByTestId("mini-play")).toHaveAttribute("aria-busy", "true");

    // …and recovers: once seg-1 finishes loading, the loading state clears and the
    // seeker re-enables.
    releaseSeg1();
    await expect(page.getByTestId("scrub")).not.toHaveAttribute("data-loading", "true", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("mini-play")).toBeEnabled();
  });
});

// ── Spoken-sentence highlight (folded from sentence-highlight.spec.ts) ──────────
test.describe("Spoken-sentence highlight", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context); // short beat; no speed — 0.5s fixture
  });

  test("highlights the spoken sentence within the paragraph and advances with playback", async ({ page, uid }) => {
    // One paragraph, four clearly-separated sentences (the LIGHTHOUSE fixture). Each
    // is LONG (well over the ~3s chunk floor) so it survives as its own chunk.
    const id = await insert(uid, {
      title: "Lighthouse",
      body_markdown: LIGHTHOUSE,
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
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
