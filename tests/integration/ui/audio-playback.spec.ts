import { test, expect, supaInsert, supaGet, pace } from "./_fixtures";
import type { Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// AUDIO PLAYBACK DOMAIN — the global queue player: paragraph playback + highlight,
// gapless background-audio continuity, the playback-speed control, and snippet TTS
// handoff/error handling.
//
// Consolidated from: player-queue · paragraph-playback · background-audio ·
// playback-speed · snippet-tts. Per-worker isolation (see _fixtures.ts): clean
// slate per test. All /tts requests are stubbed with local fMP4 fixtures — never
// hits Vertex.
// ─────────────────────────────────────────────────────────────────────────────

// Decodable fMP4 fixtures. The 20s clip keeps playback ACTIVE through longer tap
// sequences (the resume mark is written from the highlight loop only WHILE
// playing); the short 0.5s clip is enough where playback just needs to start.
const AUDIO_20S = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));
const AUDIO_SHORT = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// A paragraph long enough (>~30s estimated) to clear the paragraph-coalescing
// floor, so distinct paragraphs stay distinct clips (the multi-clip assertions).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

// ── Audio queue player ─────────────────────────────────────────────────────────
test.describe("Audio queue player", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    // Short lead-in beat. NO speed preset: at 3× the whole 2-clip queue
    // (2×20.5s → ~13.6s) can FINISH during this journey's steps, ending
    // playback under the resume-mark poll.
    await pace(context);
  });

  test("paragraph Play queues a snippet; tap-to-jump, mediaSession, persist across tabs", async ({ page, uid }) => {
    // A snippet with TWO paragraphs → a two-clip queue (replaces the removed
    // "Listen to all"). Status reads "{title} - {n}/2".
    await supaInsert("snippets", [
      { user_id: uid, title: "Queue Test", body_markdown: `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`, position: 1 },
    ]);

    // Stub every /tts request with the fixture audio — never hit Vertex.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO_20S });
    });

    // Open via the list (client-side) so history has /snippets for the back
    // button + persistence check later.
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 20_000 });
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
    // buttons now). WAIT until each jump is actually PLAYING before the next
    // tap — a tap during the prior beat's pause→resume drain gets clobbered
    // by the late onPaused (#201; see feedback-audio-test-leadin-flake). This
    // latent race flaked ~1/3 of serial runs even at the REAL 1s beat.
    await expect
      .poll(() => page.evaluate(() => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
        return !!a && !a.paused;
      }), { timeout: 20_000 })
      .toBe(true);
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("2/2");
    await expect
      .poll(() => page.evaluate(() => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
        return !!a && !a.paused;
      }), { timeout: 20_000 })
      .toBe(true);
    await page.getByTestId("seg-0").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("1/2");
    await expect
      .poll(() => page.evaluate(() => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
        return !!a && !a.paused;
      }), { timeout: 20_000 })
      .toBe(true);

    // Leave the passage listening PAST the start so there's a real resume point.
    // Leaving a passage clears the live queue by design (the docked player is
    // scoped to the on-screen passage); what brings the player back on return is
    // resume-staging, which needs a saved sentence beyond (0,0). Land on seg-1
    // and wait until that furthest-played sentence is actually persisted — the
    // mark is written from the highlight loop WHILE playing, so poll it rather
    // than assume the write beat our navigation.
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("mini-status")).toContainText("2/2");
    // Same #201 guard for THIS tap: the mark only writes WHILE playing, so a
    // clobbered resume here would starve the mark-poll below.
    await expect
      .poll(() => page.evaluate(() => {
        const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
        return !!a && !a.paused;
      }), { timeout: 20_000 })
      .toBe(true);
    const sid = page.url().match(/passages\/([0-9a-f-]+)/)![1];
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
    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 20_000 });
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("Queue Test");
  });
});

// ── Paragraph playback + highlight ─────────────────────────────────────────────
async function insertSnippet(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

test.describe("Paragraph playback + highlight", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context); // short beat; no speed — 0.5s fixture (see pace() docs)
  });

  test("Play highlights the current paragraph; tapping paragraphs moves the highlight", async ({ page, uid }) => {
    // Three paragraphs (blank-line separated) -> three segments/tracks.
    const id = await insertSnippet(uid, {
      title: "Magnifica",
      body_markdown: `${longPara("First paragraph here.")}\n\n${longPara("Second paragraph here.")}\n\n${longPara("Third paragraph here.")}`,
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO_SHORT });
    });

    await page.goto(`/app/passages/${id}`);

    // The rendered view shows discrete, tappable paragraph blocks.
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-2")).toBeVisible();

    // Play -> first paragraph becomes active (highlighted).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");

    // Tap the second paragraph -> highlight moves there (paragraph navigation is
    // by tapping now; the player has no prev/next buttons).
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-0")).not.toHaveAttribute("data-active", "true");

    // Tap the third paragraph -> it becomes active (jump-to-here).
    await page.getByTestId("seg-2").click({ delay: 40 });
    await expect(page.getByTestId("seg-2")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");
  });
});

// ── Background-audio continuity (gapless, no per-clip teardown) ─────────────────
// Record the <audio> element's lifecycle events in-page so we can prove what
// happened across a clip transition. 'emptied' is the teardown signature: the
// per-clip engine does removeAttribute('src')+load() between clips, which fires
// 'emptied' and momentarily pauses — the silent gap that drops Android audio
// focus. A gapless engine fires neither.
async function instrumentAudio(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __audioLog?: Array<{ type: string; t: number; paused: boolean }> };
    w.__audioLog = [];
    const el = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    if (!el) throw new Error("player-audio element not found");
    for (const type of ["emptied", "loadstart", "pause", "play", "playing", "ended", "stalled"]) {
      el.addEventListener(type, () => w.__audioLog!.push({ type, t: el.currentTime, paused: el.paused }));
    }
  });
}
const readLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __audioLog: Array<{ type: string; t: number; paused: boolean }> }).__audioLog);

test.describe("Background-audio continuity", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context); // short beat; no speed — the 0.5s clips ARE the substance here
  });

  // A two-clip queue built from a single snippet's TWO PARAGRAPHS. Status reads
  // "{title} - {n}/2".
  async function startQueueOfTwo(page: Page, uid: string) {
    const [snip] = await supaInsert<{ id: string }>("snippets", [
      { user_id: uid, title: "Two Para Snippet", body_markdown: `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`, position: 1 },
    ]);
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO_SHORT });
    });
    await page.goto(`/app/passages/${snip.id}`);
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await instrumentAudio(page);
    await play.click();
    await expect(page.getByTestId("mini-status")).toContainText("1/2", { timeout: 20_000 });
  }

  test("auto-advancing from clip 1 to clip 2 never tears the element down (no gap)", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    // Let it advance to the second clip ON ITS OWN (no next() click).
    await expect(page.getByTestId("mini-status")).toContainText("2/2", { timeout: 30_000 });

    const log = await readLog(page);
    // The invariant is "no element TEARDOWN/REBUILD between clips". Its signature
    // is 'emptied' + 'loadstart' — and those happen only ONCE, at initial load,
    // before the first 'playing'. After the first 'playing' the gapless engine
    // produces ZERO of them; the old per-clip engine produces a fresh pair at
    // every transition. We deliberately do NOT assert on 'pause' (the ~0.5s clips
    // can finish before we read the log, racing the terminal end-of-queue pause).
    const firstPlaying = log.findIndex((e) => e.type === "playing");
    const during = firstPlaying >= 0 ? log.slice(firstPlaying + 1) : log;
    const teardown = during.filter((e) => e.type === "emptied" || e.type === "loadstart");
    expect(teardown, `unexpected teardown/rebuild between clips: ${JSON.stringify(log)}`).toHaveLength(0);
  });

  test("the same <audio> element instance is reused across the transition", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    const audio = page.getByTestId("player-audio");
    // Tag the element node, advance, and confirm it's the very same node.
    await audio.evaluate((el) => ((el as HTMLAudioElement & { __tag?: number }).__tag = 1234));
    await expect(page.getByTestId("mini-status")).toContainText("2/2", { timeout: 30_000 });
    const tag = await audio.evaluate((el) => (el as HTMLAudioElement & { __tag?: number }).__tag);
    expect(tag).toBe(1234);
  });

  test("page becoming hidden does NOT pause playback (regression guard)", async ({ page, uid }) => {
    await startQueueOfTwo(page, uid);
    await expect.poll(() => page.evaluate(() => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0);

    // Force document.hidden + dispatch visibilitychange, like backgrounding.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // The visibilitychange handler (if any) runs synchronously during dispatch, so
    // no arbitrary wait is needed — read paused right after. This guards that we have
    // NOT added a pause-on-hidden handler (the OS/browser keeps audio playing while
    // backgrounded); if someone wires document.hidden -> pause, this flips to true.
    const paused = await page.evaluate(() => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).paused);
    expect(paused).toBe(false);
  });
});

// ── TTS playback speed control ─────────────────────────────────────────────────
// Open the seeded passage and start playback → the docked player with the speed
// control is on screen. Returns the passage id (for the persistence reopen).
async function openAndPlay(page: Page): Promise<string> {
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO_20S });
  });
  await page.goto("/app");
  await page.getByTestId("snippet-card-link").first().click();
  await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 20_000 });
  await page.getByTestId("snippet-play").click();
  await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
  return page.url().match(/passages\/([0-9a-f-]+)/)![1];
}

const rateOf = (page: Page) =>
  page.getByTestId("player-audio").evaluate((el: HTMLAudioElement) => el.playbackRate);

test.describe("TTS playback speed control", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    // Short beat only — NEVER preset a speed here: these tests assert the 1×
    // default and drive the cycle themselves.
    await pace(context);
  });

  test("renders as a play-button-sized square, right-aligned, replacing the arrows", async ({ page, uid }) => {
    await supaInsert("snippets", [{ user_id: uid, title: "Speed Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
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
    await supaInsert("snippets", [{ user_id: uid, title: "Cycle Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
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
    await supaInsert("snippets", [{ user_id: uid, title: "Persist Test", body_markdown: longPara("A single paragraph."), position: 1 }]);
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

// ── Snippet text-to-speech (handoff / speech_text override / error) ────────────
test.describe("Snippet text-to-speech", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context); // short beat; no speed — asserts load/duration, not progress
  });

  test("Play hands off to the global player, which loads and plays the audio", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Listen to me", body_markdown: "# Listen\n\nThis is **spoken** text.", position: 1 },
    ])) as { id: string }[];

    // Stub the TTS endpoint so we never hit Vertex — return fMP4 audio. Regex so
    // it matches the content-addressed ?v=<hash> query.
    const requestedUrls: string[] = [];
    await page.route(new RegExp(`/app/api/snippets/${snip.id}/tts`), async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO_SHORT });
    });

    await page.goto(`/app/passages/${snip.id}`);
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The global MiniPlayer appears, playing this snippet's first paragraph.
    // The status reads "{title} - {current}/{total}" — assert it's on paragraph 1.
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("1/");

    // Paragraph 1 was fetched from its content-addressed (?v=<token>&seg=0) URL.
    // The `?v=` is now the client-derived content-stable token (clipVersion, base36) —
    // a cache-buster, NOT the storage key, which the route derives server-side from
    // seg=0 (see reader-props / clip-version). (The gapless engine eagerly fetches later
    // segments too, so assert seg=0 is AMONG the requests rather than pinning the last.)
    await expect
      .poll(() => requestedUrls.find((u) => u.includes("seg=0")) ?? "", { timeout: 20_000 })
      .toMatch(/[?&]v=[0-9a-z]+/);
    expect(requestedUrls.some((u) => u.includes("seg=0"))).toBe(true);

    // The shared <audio> loads and exposes a finite, non-zero duration — the
    // regression guard for the "0:00 / 0:00 won't play" bug.
    const audio = page.getByTestId("player-audio");
    await expect
      .poll(async () => audio.evaluate((el: HTMLAudioElement) => el.duration), { timeout: 20_000 })
      .toBeGreaterThan(0);
    const dur = await audio.evaluate((el: HTMLAudioElement) => el.duration);
    expect(Number.isFinite(dur)).toBe(true);
  });

  test("editor save preserves an existing speech_text override (Speech tab removed)", async ({ page, uid }) => {
    // The editor no longer has a Speech tab; speech_text stays a DB/API-level
    // override and an editor save must NOT clobber it (the save payload simply
    // omits the field).
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Tune me",
        body_markdown: "# Title\n\nThe **body** text.",
        speech_text: "A hand tuned spoken version.",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto(`/app/passages/${snip.id}/edit`);
    // Only Markdown + Preview remain.
    await expect(page.getByTestId("format-markdown")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("format-preview")).toBeVisible();
    await expect(page.getByTestId("format-speech")).toHaveCount(0);
    await expect(page.getByTestId("format-html")).toHaveCount(0);

    await page.getByTestId("snippet-title-input").fill("Tune me (edited)");
    await page.getByTestId("snippet-save").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${snip.id}$`), { timeout: 20_000 });

    const rows = await supaGet("snippets", `id=eq.${snip.id}&select=speech_text,title`);
    expect(rows[0].title).toBe("Tune me (edited)");
    expect(rows[0].speech_text).toBe("A hand tuned spoken version.");
  });

  test("Play button surfaces an error when synthesis fails", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Broken audio", body_markdown: "body", position: 1 },
    ])) as { id: string }[];

    await page.route(new RegExp(`/app/api/snippets/${snip.id}/tts`), async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    });

    await page.goto(`/app/passages/${snip.id}`);
    // Wait for the button (and React hydration) before clicking, else the
    // onClick no-ops on a cold page.
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The engine's fetch gets a 500 → the player surfaces the error in the bar.
    await expect(page.getByTestId("mini-error")).toBeVisible({ timeout: 20_000 });
  });
});

// ── Battery: the reading view must go quiet when paused ───────────────────────
// Regression guard for the battery work: while a passage is docked but PAUSED and
// settled, the two 60fps rAF loops (spoken-scroll highlight + MiniPlayer knob) must
// STOP — previously they ran continuously whenever a passage was docked, paused
// included, doing full-document DOM self-heal every frame. We count real
// requestAnimationFrame callbacks over a window and assert it's near-zero.
test.describe("Battery — quiet when paused", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(90_000);
    await pace(context);
  });

  test("no continuous rAF work while docked + paused (both loops idle)", async ({ page, uid }) => {
    const id = await insertSnippet(uid, {
      title: "Idle",
      body_markdown: `${longPara("Alpha paragraph.")}\n\n${longPara("Beta paragraph.")}`,
      position: 1,
    });
    // 20s clip so playback stays active while we start it.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO_20S });
    });
    // Count rAF callbacks (patched before app code runs).
    await page.addInitScript(() => {
      (window as unknown as { __raf: number }).__raf = 0;
      const orig = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        (window as unknown as { __raf: number }).__raf++;
        return orig(cb);
      };
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    const audio = page.getByTestId("player-audio");
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused), { timeout: 20_000 }).toBe(true);

    // While PLAYING the loops run (sanity: rAF is advancing).
    const playingFrames = await page.evaluate(async () => {
      const w = window as unknown as { __raf: number };
      const start = w.__raf;
      await new Promise((r) => setTimeout(r, 800));
      return w.__raf - start;
    });
    expect(playingFrames).toBeGreaterThan(30); // ~60fps × 2 loops over 0.8s

    // Pause, then wait PAST the user-idle follow-scroll window (a nudge owed when it
    // lapses keeps the loop alive briefly by design), so we measure the true idle state.
    await page.getByTestId("mini-play").click({ delay: 40 });
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused), { timeout: 10_000 }).toBe(true);
    await page.waitForTimeout(2600);

    const pausedFrames = await page.evaluate(async () => {
      const w = window as unknown as { __raf: number };
      const start = w.__raf;
      await new Promise((r) => setTimeout(r, 1500));
      return w.__raf - start;
    });
    // Both loops stopped → near-zero. (Before the fix this was ~180 over 1.5s.)
    expect(pausedFrames).toBeLessThan(20);
  });
});
