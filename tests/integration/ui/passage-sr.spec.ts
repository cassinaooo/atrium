import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Screen-reader (TalkBack) experience of the PASSAGE screen — the validated owner
// spec (see docs/screen-reader-experience.md "passage screen" + memory
// project-passage-sr-experience). The invariants under test:
//   - SR NEVER reads passage content: each paragraph is ONE labeled stop
//     ("Paragraph {i} of {n}" on the session's first focus, "{i} of {n}" after),
//     its text aria-hidden. Our TTS owns the content.
//   - Focus always pauses TTS (announcements happen in silence, by construction).
//     One carve-out: our own programmatic focus (on play / re-anchor).
//   - AT activation (Enter/Space/synthesized click without a real pointerdown)
//     toggles play/pause of the focused paragraph — sentence-seek is pointer-only.
//   - On play, focus lands on the playing paragraph; on pause, focus re-anchors
//     to the current paragraph unless the user is already on one (the pause may
//     BE the focus-pause).
//   - The docked player is invisible to AT + untabbable; the only spoken player
//     states are "rendering"/"fetching" (2s throttle) — never "paused".
// ~20s of silence (scripts/extend-silence-fixture.mjs) — these tests observe a
// clip that is genuinely PLAYING across interactions; the canonical 0.51s
// silence.m4a ends before any focus/pause assertion could run (a paused-because-
// ended clip would false-pass every pause assertion).
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence-20s.m4a"));

// Two paragraphs of LONG sentences (each clears the ~3s merge floor — see
// sentence-seek.spec.ts for why short prose would collapse to one chunk).
const TWO_PARTS =
  [
    "The first long paragraph opens here with a sentence that deliberately runs on for quite a while so that it comfortably clears the minimum chunk length the reader now enforces on every passage.",
    "It then continues with a second substantial sentence, full of clauses and commas, describing the slow and unhurried rhythm of a quiet afternoon spent reading beside a tall and sunlit window.",
  ].join(" ") +
  "\n\n" +
  [
    "Now the second paragraph begins in earnest, picking up the thread with another lengthy sentence whose only real job here is to be long enough to remain its own distinct chunk after segmentation.",
    "It carries on with a further roomy sentence, piling on plenty of detail about the characters and their surroundings so that the estimated spoken duration sits comfortably above the minimum chunk floor.",
  ].join(" ");

async function seed(uid: string): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Two Parts", body_markdown: TWO_PARTS, position: 1, collection_position: 1 },
  ]);
  return rows[0].id;
}

type P = import("@playwright/test").Page;

async function openPassage(page: P) {
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
    // X-Audio-Duration mirrors prod (the engine's pad remap + trustworthy-length
    // logic key on it). silence-20s.m4a = 40 fragments × 0.512s.
    await r.fulfill({
      status: 200,
      contentType: "audio/mp4",
      headers: { "X-Audio-Duration": "20.48" },
      body: AUDIO,
    });
  });
  await page.goto("/app");
  await page.getByRole("link", { name: /Passage: Two Parts/ }).click();
  await expect(page.getByTestId("reader-overlay")).toBeVisible();
  await expect(page.getByTestId("seg-1")).toBeVisible();
}

const audioState = (page: P) =>
  page.evaluate(() => {
    const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    return a ? { paused: a.paused, ended: a.ended, t: a.currentTime } : null;
  });

// paused BY THE APP — not because the clip ran out (which would false-pass).
const pausedMidClip = async (page: P) => {
  const s = await audioState(page);
  return !!s && s.paused && !s.ended;
};

const focusSeg = (page: P, i: number) =>
  page.evaluate((i) => {
    (document.querySelector(`[data-testid="seg-${i}"]`) as HTMLElement).focus();
  }, i);

const activeTestId = (page: P) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.testid ?? null);

async function playViaButton(page: P) {
  await page.getByTestId("snippet-play").click();
  await expect
    .poll(async () => (await audioState(page))?.paused, { timeout: 20_000 })
    .toBe(false);
}

test.describe("Passage screen — screen-reader experience", () => {
  test.beforeEach(async ({ uid }) => {
    test.setTimeout(90_000);
    await seed(uid);
  });

  test("paragraphs are single labeled stops; passage content is hidden from AT", async ({ page }) => {
    await openPassage(page);

    const seg0 = page.getByTestId("seg-0");
    const seg1 = page.getByTestId("seg-1");
    await expect(seg0).toHaveAttribute("role", "button");
    await expect(seg0).toHaveAttribute("aria-label", "Paragraph 1 of 2");
    await expect(seg1).toHaveAttribute("aria-label", "Paragraph 2 of 2");

    // The text is visible but aria-hidden — the a11y tree exposes ONLY the labels.
    await expect(seg0.locator('[aria-hidden="true"]').first()).toContainText("first long paragraph");
    const tree = await page.getByTestId("snippet-rendered").ariaSnapshot();
    expect(tree).toContain('button "Paragraph 1 of 2"');
    expect(tree).toContain('button "Paragraph 2 of 2"');
    expect(tree).not.toContain("first long paragraph");
  });

  test("the overlay is named 'Passage: {title}' and focus lands on the play button", async ({ page }) => {
    await openPassage(page);
    await expect(page.getByTestId("reader-overlay")).toHaveAttribute("aria-label", "Passage: Two Parts");
    expect(await activeTestId(page)).toBe("snippet-play");
    // The live region now carries the SAME text as the dialog label ("Passage:
    // {title}") — the old, differently-worded "Reading {title}" is gone, so the
    // title is never spoken in two different phrasings.
    await expect(page.locator('[role="status"]', { hasText: "Reading Two Parts" })).toHaveCount(0);
  });

  test("labels flip to terse after the first paragraph focus — but never mutate while focused", async ({ page }) => {
    await openPassage(page);
    await focusSeg(page, 0);
    // Others flip immediately; the focused one is frozen (a label change on the
    // focused node would make TalkBack re-announce it).
    await expect(page.getByTestId("seg-1")).toHaveAttribute("aria-label", "2 of 2");
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-label", "Paragraph 1 of 2");
    // Once it blurs, it flips too.
    await page.evaluate(() => (document.querySelector('[data-testid="snippet-play"]') as HTMLElement).focus());
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-label", "1 of 2");
  });

  test("AT focus on a paragraph pauses playback (announce in silence, by construction)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    await focusSeg(page, 1);
    await expect.poll(() => pausedMidClip(page)).toBe(true);
  });

  test("AT activation toggles the focused paragraph; sentence-seek stays pointer-only", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    await focusSeg(page, 1); // pauses (previous test's invariant)
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);
    // Past the gesture-consume window (a real user hears the label before
    // activating; only a same-gesture click ~1ms after the focus is consumed).
    await page.waitForTimeout(700);

    // Enter on the focused paragraph plays THAT paragraph (from its start).
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true");

    // A synthesized click with no real pointerdown (Orca-style activation)
    // toggles pause — it must NOT run the pointer sentence-seek path.
    await page.evaluate(() => (document.querySelector('[data-testid="seg-1"]') as HTMLElement).click());
    await expect.poll(() => pausedMidClip(page)).toBe(true);
  });

  test("a TalkBack-shaped double-tap (mouse-typed, ~0ms press) toggles — one action, no seek, no resume", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);

    // Replay the EXACT sequence measured on device (sr.probe, round 4):
    // focusin(para) then pointerdown/pointerup/click, all pointerType:"mouse",
    // 0-1ms apart, at the paragraph's center. The focus pauses; the click must
    // CONSUME that pause (same gesture), not resume or seek.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-0"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      el.focus();
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    // Net effect of ONE double-tap on the playing paragraph: paused, stays paused.
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await page.waitForTimeout(400); // long enough for a wrong toggle-resume to show
    expect(await pausedMidClip(page)).toBe(true);
  });

  test("an AT double-tap on a DIFFERENT paragraph plays it in ONE gesture (owner round-5)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // paragraph 0 playing, focus on seg-0

    // One TalkBack-shaped gesture on paragraph 1: focus (pauses the playing
    // paragraph) + click 1ms later. The click must NOT be consumed here — the
    // user asked for a different paragraph, so it plays from its start.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-1"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      el.focus();
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);
  });

  test("a real mouse press (human duration) still sentence-seeks", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    // delay:40 = a human press duration — the device-measured discriminator
    // (TalkBack's synthesized press is 0-1ms; see sr-reading.ts isRealPointer).
    const target = page.locator('[data-testid="seg-1"] [data-sentence]').first();
    await target.click({ delay: 40 });
    // The pointer path runs seekToSentence -> paragraph 1 becomes the active track.
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
  });

  test("on play focus lands on the playing paragraph; on pause it re-anchors there", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    // Play moved focus to the playing paragraph — and did NOT pause it (the
    // programmatic-focus carve-out).
    await expect.poll(() => activeTestId(page)).toBe("seg-0");
    expect((await audioState(page))?.paused).toBe(false);

    // Pause via the button: focus re-anchors to the current paragraph.
    await page.getByTestId("snippet-play").click();
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await expect.poll(() => activeTestId(page)).toBe("seg-0");
  });

  test("the SR cursor follows playback across a paragraph advance (owner round-4)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // focus lands on seg-0 (playing)
    await expect.poll(() => activeTestId(page)).toBe("seg-0");

    // Wait for the gapless queue to append clip 1 (each silence clip is ~20.5s),
    // then jump the media timeline near its end — the engine advances into
    // paragraph 1 exactly like a natural auto-advance.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 21;
    });
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.currentTime = a.duration - 0.4;
    });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
    // Focus was on a paragraph, so it follows the playing paragraph — swipe-right
    // from here is always "next of what I hear".
    await expect.poll(() => activeTestId(page)).toBe("seg-1");
  });

  test("the inter-paragraph hold: the advance fires at the silence beat; audio never pauses", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);

    // Wait until clip 0 (20.48s samples) + its ~1s pad + some of clip 1 are
    // buffered, then jump near the end of clip 0's REAL samples.
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
      return !!a && Number.isFinite(a.duration) && a.duration > 22;
    });
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      a.currentTime = 20.3; // 0.18s before the pad begins
    });
    // TRACK_CHANGED fires at pad START (the announcement beat), ~1s before
    // paragraph 1's samples — and the element keeps playing through it.
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 5_000 });
    const s = await audioState(page);
    expect(s?.paused).toBe(false);
    expect(s?.ended).toBe(false);
  });

  test("?srrd=word: conformant 'paragraph' role word + always-terse labels", async ({ page }) => {
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO });
    });
    await page.goto("/app?srrd=word");
    await page.getByRole("link", { name: /Passage: Two Parts/ }).click();
    await expect(page.getByTestId("seg-1")).toBeVisible();
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-roledescription", "paragraph");
    // The role slot teaches, so the label is terse from the very first focus.
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-label", "1 of 2");
  });

  test("?srrd=blank: the whitespace suppression variant (device-measured hack)", async ({ page }) => {
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO });
    });
    await page.goto("/app?srrd=blank");
    await page.getByRole("link", { name: /Passage: Two Parts/ }).click();
    await expect(page.getByTestId("seg-1")).toBeVisible();
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-roledescription", " ");
    // Labels keep the verbose-once machinery in this variant.
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-label", "Paragraph 1 of 2");
  });

  test("the docked player is invisible to AT and untabbable; 'paused' is never announced", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    const mini = page.getByTestId("mini-player");
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByTestId("mini-play")).toHaveAttribute("tabindex", "-1");
    await expect(page.getByTestId("mini-seek")).toHaveAttribute("tabindex", "-1");
    await expect(page.getByRole("region", { name: "Now playing" })).toHaveCount(0);

    await page.getByTestId("snippet-play").click(); // pause
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await expect(page.locator('[role="status"]', { hasText: "paused" })).toHaveCount(0);
  });

  test("reading chrome: back is 'Go back to home'; title/meta are not SR stops", async ({ page }) => {
    await openPassage(page);
    await expect(page.getByTestId("back-button")).toHaveAttribute("aria-label", "Go back to home");
    await expect(page.locator("h1.read-title")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator(".read-meta")).toHaveAttribute("aria-hidden", "true");
  });
});
