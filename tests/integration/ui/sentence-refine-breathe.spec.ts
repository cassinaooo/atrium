import { test, expect, supaInsert, pace } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Long sentences (each well over the ~3s merge floor) so every one survives as its
// own chunk → per-sentence breathing/gate assertions stay meaningful.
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

// Distinct sentence indices rendered in a segment (spans can split across lines).
async function sentenceCount(page: import("@playwright/test").Page, seg: number): Promise<number> {
  return page.evaluate((seg) => {
    const idx = new Set<number>();
    document
      .querySelectorAll(`[data-testid="seg-${seg}"] [data-sentence]`)
      .forEach((s) => idx.add(Number((s as HTMLElement).dataset.sentence)));
    return idx.size;
  }, seg);
}

// How many spans in a segment are currently breathing (data-refining) with a real
// running breathe animation (not just the attribute).
async function breathingCount(page: import("@playwright/test").Page, seg: number): Promise<number> {
  return page.evaluate((seg) => {
    let n = 0;
    document
      .querySelectorAll(`[data-testid="seg-${seg}"] [data-sentence][data-refining="true"]`)
      .forEach((s) => {
        const name = getComputedStyle(s as Element).animationName;
        if (name && name.includes("ssh-breathe")) n++;
      });
    return n;
  }, seg);
}

// A full-paragraph alignment with `n` evenly-spaced, certain sentence starts.
function fullAlignment(n: number, audioSec = 100) {
  return {
    aligner_version: 1,
    audio_sec: audioSec,
    sentences: Array.from({ length: n }, (_, i) => ({
      i,
      start: (i / n) * audioSec,
      end: ((i + 1) / n) * audioSec,
      score: 0.95,
    })),
    words: [],
    quality: { ok: true, low_conf_from_index: null, mean_score: 0.95, span_coverage: 0.99 },
  };
}

test.describe("Sentence refining 'breathe' state + audio-certainty gate", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    test.setTimeout(90_000);
    // Opt this spec into the alignment-ON experience (breathing + audio gate) without a
    // separate build — isAlignmentEnabled() honors this cookie on the client. CI's
    // estimate-mode specs don't set it, so they keep alignment off.
    const url = new URL(baseURL ?? "http://localhost:3000");
    await context.addCookies([
      { name: "test-alignment", value: "1", domain: url.hostname, path: "/" },
    ]);
    await pace(context); // short lead-in beat (test-pace cookie); alignment behavior unaffected
  });

  test("a sentence pending alignment BREATHES, then stabilizes once aligned", async ({ page, uid }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });

    // Control alignment delivery: 204 (miss) until we flip it ON.
    const ready = { on: false };
    let segCount = 4;
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/align\?/, async (r) => {
      if (ready.on) {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fullAlignment(segCount)) });
      } else {
        await r.fulfill({ status: 204, body: "" });
      }
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => sentenceCount(page, 0), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    segCount = await sentenceCount(page, 0);

    // Play → segment 0 is requested for alignment; with 204s in flight, its
    // sentences should be REFINING (breathing).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => breathingCount(page, 0), { timeout: 15_000 }).toBeGreaterThan(0);

    // Now alignment lands → the paragraph stabilizes: no sentence keeps breathing.
    ready.on = true;
    await expect.poll(() => breathingCount(page, 0), { timeout: 20_000 }).toBe(0);
  });

  test("breathing is scoped to active + tapped (warm-ahead prefetch does NOT breathe; a tapped far paragraph does)", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Two", body_markdown: TWO_PARTS, position: 1 });

    // Segment 0 aligns immediately; segment 1 stays a miss (pending).
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/align\?/, async (r) => {
      const seg = Number(new URL(r.request().url()).searchParams.get("seg"));
      if (seg === 0) {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fullAlignment(3)) });
      } else {
        await r.fulfill({ status: 204, body: "" });
      }
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => sentenceCount(page, 1), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    // Freeze on seg-0 so it stays the active segment (the ~0.5s silence clip would
    // otherwise advance to seg-1, making IT active and legitimately refining).
    // WAIT for playback to actually start (!a.paused) — not just for the duration to
    // be known: after the SR lead-in beat (#201, ~1s) the element resumes on its own,
    // so freezing on duration alone races that timer, which then plays the clip out
    // and advances to seg-1. Once the lead-in has fired it won't resume us again.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
    });
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.pause();
      a.currentTime = 0;
    });

    // Segment 1 is only a warm-ahead PREFETCH (pending alignment) — it must NOT breathe;
    // breathing background paragraphs the reader isn't engaged with is the bug we fixed.
    await page.waitForTimeout(1500);
    expect(await breathingCount(page, 1)).toBe(0);

    // But TAP a sentence in the far paragraph (a jump): now it's actively being refined
    // for that jump → it breathes, independent of the playhead position.
    const last = (await sentenceCount(page, 1)) - 1;
    await page.locator(`[data-testid="seg-1"] [data-sentence="${last}"]`).first().click({ delay: 40 });
    await expect.poll(() => breathingCount(page, 1), { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test("AUDIO GATE: tapping a non-zero sentence does NOT start audio until its start is certain", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });
    const ready = { on: false };
    let segCount = 4;
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/align\?/, async (r) => {
      if (ready.on) {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fullAlignment(segCount)) });
      } else {
        await r.fulfill({ status: 204, body: "" });
      }
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => sentenceCount(page, 0), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    segCount = await sentenceCount(page, 0);
    const last = segCount - 1;

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    // Playback starts only after the SR lead-in beat — WAIT for it, so the lead-in
    // timer has already fired (it won't resume the element again after we freeze it).
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0 && !a.paused;
    });
    // Freeze at the clip start so "did audio jump?" is unambiguous (the silent fixture
    // is ~0.5s and would otherwise end). The seek itself works regardless of play state.
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.pause();
      a.currentTime = 0;
    });

    // Tap the LAST sentence while alignment is NOT known. The gate must keep audio
    // from jumping there (no certain start) — currentTime stays near the start.
    await page.locator(`[data-testid="seg-0"] [data-sentence="${last}"]`).first().click({ delay: 40 });
    await page.waitForTimeout(2500); // well within the resolver's fallback ceiling
    const dur = await page.evaluate(
      () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).duration
    );
    const before = await page.evaluate(
      () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime
    );
    expect(before).toBeLessThan(dur * 0.3); // did NOT jump to the last sentence

    // The tapped sentence is pinned + refining while it waits.
    await expect.poll(() => breathingCount(page, 0), { timeout: 5_000 }).toBeGreaterThan(0);

    // Alignment lands → now the start is certain → the deferred jump resolves and
    // audio moves to the last sentence (frac ≈ last/segCount of the clip).
    ready.on = true;
    await expect
      .poll(
        async () =>
          page.evaluate(
            () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime
          ),
        { timeout: 20_000 }
      )
      .toBeGreaterThan(dur * (last / segCount) - dur * 0.1);
  });

  // #128 — the scrubber must not paint ESTIMATED snap-markers / clip time for a
  // freshly-active cold paragraph and then shift them when alignment lands. Until the
  // paragraph SETTLES (its canonical alignment arrives, or the poll gives up), the
  // markers are withheld + the time reads "--:--" + the seeker is disabled; then the
  // real markers + time are revealed all-at-once.
  test("SETTLE: scrubber markers + clip time are withheld (--:--) until alignment lands, then revealed", async ({
    page,
    uid,
  }) => {
    const id = await insert(uid, { title: "Lighthouse", body_markdown: LIGHTHOUSE, position: 1 });
    const ready = { on: false };
    let segCount = 4;
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/align\?/, async (r) => {
      if (ready.on) {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fullAlignment(segCount)) });
      } else {
        await r.fulfill({ status: 204, body: "" });
      }
    });
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    const markerCount = () => page.locator('[data-testid="scrub"] .scrub-marker').count();
    const durText = () => page.locator('[data-testid="mini-player"] .time span').last().textContent();

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => sentenceCount(page, 0), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    segCount = await sentenceCount(page, 0);

    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    // Let the clip's real length land (duration ready), then freeze on seg 0. Now ONLY
    // the missing alignment keeps the paragraph unsettled — so this isolates the settle
    // gate from the duration/loading gate.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 0;
    });
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.pause();
      a.currentTime = 0;
    });
    await page.waitForTimeout(1000);

    // PENDING (204s): markers withheld, duration reads "--:--", seeker disabled — the
    // estimate is never painted on the scrubber.
    expect(await markerCount()).toBe(0);
    expect((await durText())?.trim()).toBe("--:--");
    await expect(page.getByTestId("mini-seek")).toBeDisabled();

    // Alignment lands → the paragraph settles → real markers + a real time appear
    // all-at-once, and the seeker re-enables.
    ready.on = true;
    await expect.poll(markerCount, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    await expect(page.getByTestId("mini-seek")).toBeEnabled();
    expect((await durText())?.trim()).not.toBe("--:--");
  });
});
