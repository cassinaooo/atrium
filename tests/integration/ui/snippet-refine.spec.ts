import { test, expect, supaInsert, supaGet, pace } from "./_fixtures";
import type { Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// SNIPPET REFINE DOMAIN — "Refine with LLM" dissolved into the reading view, plus
// the player-lifecycle invariants around refine (leaving/refining stops audio).
//
// Consolidated from: snippet-refine · refine-player-lifecycle. The refine endpoint
// is intercepted at the browser boundary (no Gemini in CI); preview TTS likewise.
// Per-worker isolation (see _fixtures.ts).
// ─────────────────────────────────────────────────────────────────────────────

// A short, real fMP4 so the docked player + scrubber actually mount when a
// streamed paragraph is played through the standard reader.
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Each refined paragraph must clear the ~30s paragraph-coalescing floor or the three
// would merge into one reading segment (the tests tap seg-1 + assert seg-2).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the section past the coalescing floor so it stays its own segment. ".repeat(6);

// ── Refine with LLM (streams inline into the standard reader) ───────────────────
const BODY = "# Hello\n\nFirst paragraph.\n\nSecond paragraph.";
const REFINED = `${longPara("Title: Hello")}\n\n${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`;

async function seedSnippet(uid: string, extra: Record<string, unknown> = {}) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Refinable", body_markdown: BODY, position: 1, ...extra },
  ]);
  return row.id;
}

function interceptRefine(page: Page, id: string, body = REFINED) {
  return page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { "x-refine-prompt-version": "v2" },
      body,
    });
  });
}

test.describe("Refine with LLM (inline reader)", () => {
  test.beforeEach(async ({ context }) => {
    await pace(context); // short lead-in beat; no speed — 0.5s fixture
  });

  test("refine streams into the STANDARD reader (sentence spans + tap-to-play), promotes once on completion, and revert restores the original", async ({ page, uid }) => {
    const id = await seedSnippet(uid);
    await interceptRefine(page, id);

    // Preview TTS (the content-addressed audio path used while streaming, before the
    // text is saved): the engine POSTs the paragraph's spoken text in the body and the
    // route streams synth-on-miss, so the docked player mounts on a real clip.
    let previewPosted: string | null = null;
    await page.route("**/api/tts/preview**", async (route) => {
      if (route.request().method() === "POST") {
        previewPosted = (route.request().postDataJSON() as { text: string }).text;
        await route.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
      } else {
        await route.continue();
      }
    });
    // The snippet route should NOT be hit for audio while streaming (text isn't
    // saved) — but if anything falls back to it, serve audio so we never hang.
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    // PROMOTE-ON-COMPLETION (all-or-nothing): count the refined_markdown PATCHes and
    // GATE the first one on a promise the test releases after the in-window
    // assertions — deterministic regardless of runner speed, and no 12s fixed delay
    // (the "gate it, don't time it" convention — see feedback-test-quality).
    let refinedPatches = 0;
    let releasePromote!: () => void;
    const promoteGate = new Promise<void>((r) => (releasePromote = r));
    await page.route(`**/api/snippets/${id}`, async (route) => {
      const req = route.request();
      const isRefinePatch =
        req.method() === "PATCH" && "refined_markdown" in (req.postDataJSON() ?? {});
      if (isRefinePatch && ++refinedPatches === 1) {
        await promoteGate;
      }
      await route.fallback();
    });

    await page.goto(`/app/passages/${id}`);

    await page.getByTestId("snippet-refine").click();
    await page.getByTestId("refine-instructions").fill("Skip footnotes.");
    await page.getByTestId("refine-run").click();

    // The streamed refinement renders in the STANDARD reading view — the same
    // `snippet-rendered` / `seg-N` blocks a normal passage uses, NOT a parallel
    // refine-only preview. Assert INSIDE the delayed-promote window.
    await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello", { timeout: 15_000 });
    await expect(page.getByTestId("seg-2")).toContainText("Second paragraph.");
    // The parallel one-off preview UI is gone.
    await expect(page.getByTestId("refine-seg-0")).toHaveCount(0);

    // Bells & whistles: sentences are wrapped as tap-to-seek spans (post-hydration).
    const sentences = page.locator('[data-testid="seg-1"] [data-sentence]');
    await expect.poll(() => sentences.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

    // Tap a sentence in a streamed paragraph → it warms preview for THAT paragraph
    // and docks the standard player (groupId === snippet → paragraph highlight).
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect.poll(() => previewPosted, { timeout: 15_000 }).toContain("First paragraph.");
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });

    // In-window assertions done — let the held promote PATCH proceed.
    releasePromote();

    // PROMOTE happens once, on completion (not progressively): the saved value is the
    // FULL refinement, and only one refined_markdown PATCH ever fires.
    await expect
      .poll(
        async () =>
          (await supaGet<{ refined_markdown: string | null }>(
            "snippets",
            `id=eq.${id}&select=refined_markdown`
          ))[0]?.refined_markdown,
        { timeout: 15_000 }
      )
      .toBe(REFINED);
    expect(refinedPatches).toBe(1);
    const [accepted] = await supaGet<{
      refine_prompt_version: string | null;
      body_markdown: string;
    }>("snippets", `id=eq.${id}&select=refine_prompt_version,body_markdown`);
    expect(accepted.refine_prompt_version).toBe("v2");
    expect(accepted.body_markdown).toBe(BODY); // canonical body untouched

    // …and the standard reading view continues to show the refined text + banner.
    await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello", {
      timeout: 30_000, // promote PATCH + content refresh under parallel-worker load
    });
    await expect(page.getByTestId("refine-revert")).toBeVisible();

    // SEAMLESS handoff: completing the refinement does NOT tear the player down — it
    // stays docked for the passage (the preview audio is byte-identical to the saved
    // clips, so nothing is rebuilt). (Revert below DOES reset it.)
    await expect(page.getByTestId("mini-player")).toBeVisible();

    // Revert -> original text everywhere, banner gone.
    const revertDone = page.waitForResponse(
      (r) => r.url().includes(`/app/api/snippets/${id}`) && r.request().method() === "PATCH"
    );
    await page.getByTestId("refine-revert").click();
    await revertDone;
    const [reverted] = await supaGet<{ refined_markdown: string | null }>(
      "snippets",
      `id=eq.${id}&select=refined_markdown`
    );
    expect(reverted.refined_markdown).toBeNull();
    await expect(page.getByTestId("snippet-rendered")).not.toContainText("Title: Hello", {
      timeout: 15_000,
    });
  });

  test("auto-apply retries a transient PATCH failure and still persists", async ({ page, uid }) => {
    // The reported bug: the refinement is produced but the follow-up save drops
    // on a flaky mobile connection, losing it ("failed partway — nothing was
    // saved"). The client now retries the PATCH; a one-off transient failure
    // must not lose the refinement.
    const id = await seedSnippet(uid);
    await interceptRefine(page, id);

    let patchAttempts = 0;
    await page.route(`**/api/snippets/${id}`, async (route) => {
      if (route.request().method() === "PATCH" && ++patchAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "transient" }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-refine").click();
    await page.getByTestId("refine-run").click();

    await expect
      .poll(
        async () =>
          (await supaGet<{ refined_markdown: string | null }>(
            "snippets",
            `id=eq.${id}&select=refined_markdown`
          ))[0]?.refined_markdown,
        { timeout: 15_000 }
      )
      .toBe(REFINED);
    expect(patchAttempts).toBeGreaterThanOrEqual(2); // first failed, retry saved it
  });

  test("Refine further iterates on the current refined text", async ({ page, uid }) => {
    const id = await seedSnippet(uid, { refined_markdown: REFINED, refine_prompt_version: "v2" });
    const bodies: { base_text?: string; instructions?: string }[] = [];
    await page.route(`**/api/snippets/${id}/refine`, async (route) => {
      bodies.push(route.request().postDataJSON() as { base_text?: string });
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        headers: { "x-refine-prompt-version": "v2" },
        body: REFINED.replace("Title:", "Heading:"),
      });
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("refine-iterate-open")).toBeVisible();
    await page.getByTestId("refine-iterate-open").click();
    await page.getByTestId("refine-instructions").fill("Use 'Heading' instead.");
    await page.getByTestId("refine-run").click();

    await expect(page.getByTestId("snippet-rendered")).toContainText("Heading: Hello", {
      timeout: 30_000, // auto-apply PATCH + router.refresh under parallel-worker load
    });
    expect(bodies[0].base_text).toBe(REFINED); // iterated on the refined text
    expect(bodies[0].instructions).toBe("Use 'Heading' instead.");
  });

  test("cancel during the waiting gap persists nothing", async ({ page, uid }) => {
    const id = await seedSnippet(uid);
    await page.route(`**/api/snippets/${id}/refine`, async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        headers: { "x-refine-prompt-version": "v2" },
        body: REFINED,
      });
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-refine").click();
    await page.getByTestId("refine-run").click();
    await expect(page.getByTestId("refine-waiting")).toBeVisible();

    await page.getByTestId("refine-stop").click();
    await expect(page.getByTestId("snippet-refine")).toBeVisible();
    await expect(page.getByText("Refinement failed")).not.toBeVisible();

    const [row] = await supaGet<{ refined_markdown: string | null }>(
      "snippets",
      `id=eq.${id}&select=refined_markdown`
    );
    expect(row.refined_markdown).toBeNull();
  });

  test("a refine failure shows an error and persists nothing", async ({ page, uid }) => {
    const id = await seedSnippet(uid);
    await page.route(`**/api/snippets/${id}/refine`, async (route) => {
      await route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "Refinement failed" }),
      });
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-refine").click();
    await page.getByTestId("refine-run").click();

    await expect(page.getByText("Refinement failed. Try again.")).toBeVisible();
    const [row] = await supaGet<{ refined_markdown: string | null }>(
      "snippets",
      `id=eq.${id}&select=refined_markdown`
    );
    expect(row.refined_markdown).toBeNull();
  });

  test("the reading view renders the refined version when one is active", async ({ page, uid }) => {
    const id = await seedSnippet(uid, {
      title: "Already refined",
      refined_markdown: REFINED,
      refine_prompt_version: "v2",
    });

    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello");
    await expect(page.getByTestId("refine-revert")).toBeVisible();
  });
});

// ── Refine ↔ player lifecycle ──────────────────────────────────────────────────
// The player must not outlive — or survive a content change to — the passage it
// belongs to: leaving the passage hard-stops the audio (not just hides the bar), and
// starting a refine resets the player so nothing keeps playing the now-stale content.
const LIFECYCLE_BODY = `${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`;

async function seedLifecycle(uid: string, extra: Record<string, unknown> = {}) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Lifecycle", body_markdown: LIFECYCLE_BODY, position: 1, ...extra },
  ]);
  return row.id;
}

function audioPaused(page: Page) {
  return page.evaluate(() => {
    const a = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
    return !a || a.paused;
  });
}

test.describe("Refine ↔ player lifecycle", () => {
  test.beforeEach(async ({ context }) => {
    await pace(context); // short lead-in beat; no speed — 0.5s fixture
  });

  test("leaving the passage hard-stops its audio (no orphaned playback)", async ({ page, uid }) => {
    const id = await seedLifecycle(uid);
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => audioPaused(page)).toBe(false); // actually playing

    // Go back to home — the passage unmounts.
    await page.goto("/app");
    await expect(page.getByTestId("mini-player")).toHaveCount(0);
    // The global <audio> is paused + cleared (engine stopped), not left playing.
    await expect.poll(() => audioPaused(page)).toBe(true);
  });

  test("starting a refine resets the player (stale content stops playing)", async ({ page, uid }) => {
    const id = await seedLifecycle(uid);
    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });
    // Hold the refine stream open so we observe the reset (not a promote).
    await page.route(`**/api/snippets/${id}/refine`, async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "x-refine-prompt-version": "v2" }, body: LIFECYCLE_BODY });
    });

    await page.goto(`/app/passages/${id}`);
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => audioPaused(page)).toBe(false);

    await page.getByTestId("snippet-refine").click();
    await page.getByTestId("refine-run").click();

    // The player is reset the instant the refine begins.
    await expect(page.getByTestId("mini-player")).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => audioPaused(page)).toBe(true);
  });
});
