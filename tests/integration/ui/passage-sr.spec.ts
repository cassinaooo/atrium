import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Screen-reader (TalkBack) experience of the PASSAGE screen — the validated owner
// spec (see docs/screen-reader-experience.md "passage screen" + memory
// project-passage-sr-experience). Device round 7 replaced role-bearing paragraph
// stops with SHADOW elements ("the platform is not designed for what we're trying
// to do; let's cheat"). The invariants under test:
//   - The SR interface is a role-less shadow <p> per paragraph holding ONLY the
//     label ("Paragraph {i} of {n}" once, "{i} of {n}" after): no role, no
//     aria-roledescription, no actionable state ⇒ the platform appends NOTHING
//     ("button", "double tap to activate"). The real paragraph is aria-hidden.
//   - The shadow stretches over its paragraph with pointer-events:none, so a
//     TalkBack double-tap (a synthesized tap at the focused node's center) falls
//     through to the real paragraph, whose click routing recognizes the AT event
//     shape (isRealPointer) and TOGGLES playback — sentence-seek is pointer-only.
//   - On play, focus lands on the playing paragraph's shadow; on pause it
//     re-anchors there; while playing, focus follows gapless auto-advance.
//     Enter/Space on the focused shadow toggles.
//   - The docked player is invisible to AT + untabbable; the only spoken player
//     states are "rendering"/"fetching" (2s throttle) — never "paused".
// ~20s of silence (scripts/extend-silence-fixture.mjs) — these tests observe a
// clip that is genuinely PLAYING across interactions; the canonical 0.51s
// silence.m4a ends before any pause assertion could run (a paused-because-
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

const activeTestId = (page: P) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.testid ?? null);

async function playViaButton(page: P) {
  await page.getByTestId("snippet-play").click();
  await expect
    .poll(async () => (await audioState(page))?.paused, { timeout: 20_000 })
    .toBe(false);
}

test.describe("Passage screen — screen-reader experience", () => {
  test.beforeEach(async ({ page, uid }) => {
    test.setTimeout(90_000);
    // The inter-paragraph HOLD (encoded-silence pad) is gated behind the
    // Settings → ACCESSIBILITY "Screen reader gaps" flag (default OFF). This is
    // the screen-reader passage suite — the exact context where the gap belongs
    // ON — and "the inter-paragraph hold" test below asserts the pad, so enable
    // the on-device flag before any navigation.
    await page.addInitScript(() => localStorage.setItem("sr-gaps.enabled", "true"));
    await seed(uid);
  });

  test("the SR interface is role-less shadow labels; passage content and chatter-bearing roles are gone", async ({ page }) => {
    await openPassage(page);

    // The ROUND-7 shadows, restored (owner, round 13): bare text nodes — the
    // only variant that provably announced clean labels on device. No role,
    // no aria-label, no roledescription, nothing actionable.
    const sr0 = page.getByTestId("seg-sr-0");
    const sr1 = page.getByTestId("seg-sr-1");
    await expect(sr0).toHaveText("Paragraph 1 of 2");
    await expect(sr1).toHaveText("Paragraph 2 of 2");
    await expect(sr0).not.toHaveAttribute("role");
    await expect(sr0).not.toHaveAttribute("aria-label");
    await expect(sr0).not.toHaveAttribute("aria-roledescription");

    // The real paragraphs are fully hidden from AT.
    await expect(page.getByTestId("seg-0")).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByTestId("seg-0")).not.toHaveAttribute("role");

    // The a11y tree exposes ONLY the shadow text — as paragraphs, not buttons.
    const tree = await page.getByTestId("snippet-rendered").ariaSnapshot();
    expect(tree).toContain("Paragraph 1 of 2");
    expect(tree).toContain("Paragraph 2 of 2");
    expect(tree).not.toContain("button");
    expect(tree).not.toContain("first long paragraph");
  });

  test("the SR shadow carries no absolute font-size, so TalkBack's formatting recital is gated off — but the label survives", async ({ page }) => {
    await openPassage(page);
    // TalkBack announces a WEB node's text formatting ("start 18 pixels color
    // black … font Source Serif") ONLY when the node's accessible text carries
    // an AbsoluteSizeSpan (supportInlineFormatting → hasTargetSpan(
    // AbsoluteSizeSpan) in the TalkBack source). Chromium adds that span only
    // for a static-text node whose Blink serialization set kFontSize, which it
    // does only for a NON-ZERO SpecifiedFontSize (ax_object.cc `if (FontSize())`).
    // So font-size:0 on the invisible shadow removes the span and gates the whole
    // recital off — no matter how often cursor-follow resets the formatting
    // history at auto-advance boundaries. (Device-verified separately; here we
    // pin the CSS lever + prove the label is NOT pruned by the zero size.)
    const sr0 = page.getByTestId("seg-sr-0");
    await expect(sr0).toHaveCSS("font-size", "0px");
    // The label text stays in the a11y tree at font-size:0 (verified in
    // Chromium: the static text keeps its name and is not ignored).
    await expect(sr0).toHaveText("Paragraph 1 of 2");
    const tree = await page.getByTestId("snippet-rendered").ariaSnapshot();
    expect(tree).toContain("Paragraph 1 of 2");
  });

  test("the shadow overlays its paragraph and lets every tap fall through", async ({ page }) => {
    await openPassage(page);
    // Geometry: the shadow covers the paragraph, so TalkBack's focus rect and
    // its double-tap center land on the paragraph itself.
    const boxes = await page.evaluate(() => {
      const s = (document.querySelector('[data-testid="seg-sr-0"]') as HTMLElement).getBoundingClientRect();
      const p = (document.querySelector('[data-testid="seg-0"]') as HTMLElement).getBoundingClientRect();
      const cx = s.left + s.width / 2;
      const cy = s.top + s.height / 2;
      const hit = document.elementFromPoint(cx, cy) as HTMLElement | null;
      return {
        overlap: Math.abs(s.top - p.top) < 2 && Math.abs(s.height - p.height) < 24 && s.width > 100,
        // pointer-events:none — a hit test at the shadow's center resolves to
        // the REAL paragraph's content, never the shadow.
        hitInsidePara: !!hit?.closest('[data-testid="seg-0"]'),
        hitIsShadow: hit?.dataset?.testid === "seg-sr-0",
      };
    });
    expect(boxes.overlap).toBe(true);
    expect(boxes.hitInsidePara).toBe(true);
    expect(boxes.hitIsShadow).toBe(false);
  });

  test("the overlay is named 'Passage: {title}' and focus lands on the play button", async ({ page }) => {
    await openPassage(page);
    await expect(page.getByTestId("reader-overlay")).toHaveAttribute("aria-label", "Passage: Two Parts");
    // NOT focusable: a focusable dialog container is where Chromium parks DOM
    // focus during shadow-to-shadow transitions — TalkBack's context then
    // bounces through this text-rich node on every swipe and re-announces text
    // formatting (round 9, probe-verified).
    await expect(page.getByTestId("reader-overlay")).not.toHaveAttribute("tabindex");
    expect(await activeTestId(page)).toBe("snippet-play");
    // The live region carries the SAME text as the dialog label ("Passage:
    // {title}") — the old, differently-worded "Reading {title}" is gone, so the
    // title is never spoken in two different phrasings.
    await expect(page.locator('[role="status"]', { hasText: "Reading Two Parts" })).toHaveCount(0);
  });

  test("labels flip to terse after the first shadow focus — but never mutate while focused", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // focus-on-play lands on shadow 0
    // Others flip immediately; the focused one is frozen (a text change on the
    // focused node would make TalkBack re-announce it).
    await expect(page.getByTestId("seg-sr-1")).toHaveText("2 of 2");
    await expect(page.getByTestId("seg-sr-0")).toHaveText("Paragraph 1 of 2");
    // Once focus moves on, it flips too.
    await page.evaluate(() => (document.querySelector('[data-testid="snippet-play"]') as HTMLElement).focus());
    await expect(page.getByTestId("seg-sr-0")).toHaveText("1 of 2");
  });

  test("labels get MINIMAL from the third announcement on: 'Paragraph 1 of 3' → '2 of 3' → '3'", async ({ page, uid }) => {
    // A THREE-paragraph passage so a third label exists to reach the minimal tier.
    const THREE =
      [
        "The first long paragraph opens here with a sentence that deliberately runs on for quite a while so that it comfortably clears the minimum chunk length the reader enforces on every passage.",
        "The second substantial paragraph continues with clauses and commas describing the slow and unhurried rhythm of a quiet afternoon spent reading beside a tall and sunlit window somewhere.",
        "The third and final paragraph closes the passage with one more roomy sentence whose only job here is to exist as a distinct third block so a third screen-reader label is present.",
      ].join("\n\n");
    await supaInsert("snippets", [
      { user_id: uid, title: "Three Parts", body_markdown: THREE, position: 1, collection_position: 1 },
    ]);
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.48" }, body: AUDIO });
    });
    await page.goto("/app");
    await page.getByRole("link", { name: /Passage: Three Parts/ }).click();
    await expect(page.getByTestId("reader-overlay")).toBeVisible();
    await expect(page.getByTestId("seg-2")).toBeVisible();

    // Before any announcement: ALL full.
    await expect(page.getByTestId("seg-sr-0")).toHaveText("Paragraph 1 of 3");
    await expect(page.getByTestId("seg-sr-2")).toHaveText("Paragraph 3 of 3");

    // Announcement #1 (Listen focuses paragraph 0): it's FULL (frozen), the rest TERSE.
    await playViaButton(page);
    await expect(page.getByTestId("seg-sr-0")).toHaveText("Paragraph 1 of 3");
    await expect(page.getByTestId("seg-sr-1")).toHaveText("2 of 3");
    await expect(page.getByTestId("seg-sr-2")).toHaveText("3 of 3");

    // Announcement #2 (AT double-tap paragraph 1 → a new start): paragraph 1 is TERSE
    // (frozen at its announce tier), and every OTHER paragraph is now MINIMAL.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-1"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    await expect(page.getByTestId("seg-sr-2")).toHaveText("3"); // MINIMAL — just the number
    await expect(page.getByTestId("seg-sr-0")).toHaveText("1"); // MINIMAL too
    await expect(page.getByTestId("seg-sr-1")).toHaveText("2 of 3"); // frozen at its terse tier
  });

  test("Enter on the focused shadow toggles; a role-less click routes to toggle, not seek", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // focus on shadow 0, playing
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");

    // Enter on the shadow pauses…
    // The element's `pause` EVENT is async: el.pause() flips el.paused synchronously,
    // but the app's onPaused feedback (element 'pause' → dispatch PAUSE, PlayerProvider)
    // runs a task later. If we press the resume Enter before that event drains, the
    // stray PAUSE lands AFTER our PLAY intent and clobbers it — engine.play() is aborted
    // by the interrupting pause (onPlayError) and playback sticks paused. A real user's
    // reaction time always lets it drain; so arm a flag on the (one-shot) 'pause' event
    // and wait for it before resuming, instead of racing the synchronous el.paused.
    await page.evaluate(() => {
      const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement;
      (window as unknown as { __pauseSeen?: boolean }).__pauseSeen = false;
      a.addEventListener("pause", () => ((window as unknown as { __pauseSeen?: boolean }).__pauseSeen = true), { once: true });
    });
    await page.keyboard.press("Enter");
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await page.waitForFunction(() => (window as unknown as { __pauseSeen?: boolean }).__pauseSeen === true);
    // …and Enter again resumes (toggle semantics).
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);

    // A synthesized click with no real pointerdown (Orca-style activation, on
    // the real paragraph — where TalkBack's fall-through tap lands) toggles
    // pause — it must NOT run the pointer sentence-seek path.
    await page.evaluate(() => (document.querySelector('[data-testid="seg-0"]') as HTMLElement).click());
    await expect.poll(() => pausedMidClip(page)).toBe(true);
  });

  test("a TalkBack-injected double-tap (touch, ~0ms press) toggles — one action, no seek", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);

    // Replay the tap TalkBack injects on activating a role-less node (sr.probe,
    // round 8): pointerdown/pointerup/click, pointerType:"touch", 0-1ms apart,
    // at the node's visible center. With the shadow pointer-events:none this
    // lands on the REAL paragraph — the sub-human press routes it to toggle,
    // NOT to the pointer sentence-seek (which restarted mid-paragraph audio on
    // device before the duration-based discriminator).
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-0"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    // Net effect of ONE double-tap on the playing paragraph: paused, stays paused.
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await page.waitForTimeout(400); // long enough for a wrong toggle-resume to show
    expect(await pausedMidClip(page)).toBe(true);
  });

  test("an AT double-tap on a DIFFERENT paragraph plays it in ONE gesture (owner round-5)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // paragraph 0 playing

    // One TalkBack-injected tap on paragraph 1: plays it from its start.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-1"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);
  });

  test("an AT tap landing on the docked player is RESCUED to the paragraph under it (round 8)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // paragraph 0 playing → mini-player visible

    // TalkBack taps the focused paragraph's VISIBLE center — when the paragraph
    // is scrolled under the docked player, the tap's TARGET is a player control
    // while its POINT is the paragraph's. Replay that: an AT-shaped click on
    // mini-play whose coordinates sit inside paragraph 1's shadow rect. The
    // rescue must route it to paragraph 1's toggle (play from start), NOT let
    // the player button swallow it.
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="mini-play"]') as HTMLElement;
      const sr = document.querySelector('[data-testid="seg-sr-1"]') as HTMLElement;
      const r = sr.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);
  });

  test("a clamped AT tap matching NO visible-center is suppressed (round 10: no wrong-paragraph toggle)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // paragraph 0 playing

    // TalkBack taps a hidden target's tap point gets CLAMPED to some point
    // inside another paragraph — far from that paragraph's own visible-center.
    // Such a tap must do NOTHING (suppressed), never toggle the paragraph it
    // happened to land in (the round-10 report: it paused the playing one).
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="seg-0"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      // A point near the paragraph's top edge — >40px from its visible center.
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + 4) };
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    // Still playing paragraph 0 — the misdirected tap changed nothing.
    await page.waitForTimeout(400);
    const s = await audioState(page);
    expect(s?.paused).toBe(false);
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
  });

  test("an AT tap on the scrubber does not scrub — the gesture undoes and the rescue toggles (round 8)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // paragraph 0 playing

    // The same injected tap, landing on the SCRUBBER (input range acts on raw
    // pointerdown — pause+fade — before any click). The sub-25ms press must be
    // recognized as AT: the scrub gesture undoes itself, and the trailing click
    // is rescued to the playing paragraph's toggle → net effect ONE clean pause,
    // playhead untouched (no seek, no restart).
    const before = await page.evaluate(
      () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime
    );
    await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="mini-seek"]') as HTMLElement;
      const sr = document.querySelector('[data-testid="seg-sr-0"]') as HTMLElement;
      const r = sr.getBoundingClientRect();
      const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
      bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      bar.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
      bar.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
    });
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    const after = await page.evaluate(
      () => (document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement).currentTime
    );
    expect(after).toBeGreaterThanOrEqual(before - 0.1); // paused in place, not restarted
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
  });

  test("resume after an AT pause re-anchors focus to the shadow (round 9: no page reset)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // playing, focus on shadow 0

    const atTap = (sel: string) =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel) as HTMLElement;
        const r = el.getBoundingClientRect();
        const xy = { clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", ...xy }));
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...xy }));
      }, sel);

    // Double-tap pauses. On a real device the tap's pointerdown BLURS the
    // focused shadow to <body> (the real paragraph is non-focusable); dispatch
    // doesn't run that default, so blur explicitly to model it.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await atTap('[data-testid="seg-0"]');
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0"); // anchored on pause

    // Double-tap again to RESUME — the round-9 bug: focus fell to the page and
    // TalkBack restarted navigation. The activation itself must re-anchor.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await atTap('[data-testid="seg-0"]');
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 20_000 }).toBe(false);
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0"); // anchored on resume too
  });

  test("a tap on a reading paragraph never blurs its SR shadow — TalkBack's formatting baseline is not reset", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // focus lands on shadow 0
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");

    // WHY THIS MATTERS (the formatting-recital root cause, from the TalkBack
    // source — FocusActor.newItemFocused): TalkBack resets its text-formatting
    // diff history on any accessibility-focus change whose source is NOT a swipe
    // (LOGICAL_NAVIGATION) or explore-by-touch (TOUCH_EXPLORATION). A web
    // element.focus() reaches it as FOCUS_SYNCHRONIZATION — a reset source. A
    // real tap on the non-focusable real paragraph BLURS the focused shadow to
    // <body> (browser default, reproduced in Chromium); our re-anchor then
    // focus()es the shadow back — a genuine focus MOVE = a reset = the next
    // swipe recites the full "18 pixels color black…" formatting. Keeping focus
    // ON the shadow through the tap (preventDefault on the paragraph's
    // pointerdown) makes focusParagraph a browser no-op (focus() on the focused
    // element fires nothing) → no reset → styles recite at most ONCE per session
    // (the initial focus-on-play), never again per play/pause/toggle.
    //
    // A focusout on the shadow IS the reset trigger; assert it never fires.
    await page.evaluate(() => {
      (window as unknown as { __srBlur: number }).__srBlur = 0;
      document
        .querySelector('[data-testid="seg-sr-0"]')!
        .addEventListener("focusout", () => {
          (window as unknown as { __srBlur: number }).__srBlur++;
        });
    });

    // A REAL press (human duration) on the paragraph. Real input runs the
    // browser's focus default — unlike the synthetic dispatch the other tests
    // use — so this genuinely exercises the blur.
    const box = (await page.getByTestId("seg-0").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 40 });

    expect(await page.evaluate(() => (window as unknown as { __srBlur: number }).__srBlur)).toBe(0);
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");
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

  test("on play focus lands on the playing paragraph's shadow; on pause it re-anchors there", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page);
    // Play moved focus to the playing paragraph's shadow — and playback runs.
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");
    expect((await audioState(page))?.paused).toBe(false);

    // Pause via the button: focus re-anchors to the current paragraph's shadow.
    await page.getByTestId("snippet-play").click();
    await expect.poll(() => pausedMidClip(page)).toBe(true);
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");
  });

  test("the SR cursor follows playback across a paragraph advance (owner round-4)", async ({ page }) => {
    await openPassage(page);
    await playViaButton(page); // focus lands on shadow 0 (playing)
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-0");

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
    // Focus was on a shadow, so it follows the playing paragraph — swipe-right
    // from here is always "next of what I hear".
    await expect.poll(() => activeTestId(page)).toBe("seg-sr-1");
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
