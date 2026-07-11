import { test, expect, supaInsert, supaGet } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// A short, real fMP4 so the docked player + scrubber actually mount when a
// streamed paragraph is played through the standard reader.
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// "Refine with LLM" — dissolved INTO the reading view (no tabs): ✨ Refine
// streams the refined markdown inline in the reading layout, AUTO-APPLIES on
// completion (persists refined_markdown; body_markdown untouched), and the
// banner offers instant lossless Revert + "Refine further". The refine
// endpoint is intercepted at the browser boundary (no Gemini in CI); preview
// TTS likewise (no synthesis in CI).

// Each refined paragraph must clear the ~30s paragraph-coalescing floor or the three
// would merge into one reading segment (the test taps seg-1 + asserts seg-2).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the section past the coalescing floor so it stays its own segment. ".repeat(6);
const BODY = "# Hello\n\nFirst paragraph.\n\nSecond paragraph.";
const REFINED = `${longPara("Title: Hello")}\n\n${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`;

async function seedSnippet(uid: string, extra: Record<string, unknown> = {}) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Refinable", body_markdown: BODY, position: 1, ...extra },
  ]);
  return row.id;
}

function interceptRefine(page: import("@playwright/test").Page, id: string, body = REFINED) {
  return page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { "x-refine-prompt-version": "v2" },
      body,
    });
  });
}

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

  // PROMOTE-ON-COMPLETION (all-or-nothing): count + delay the single refined_markdown
  // PATCH so the streamed reader stays on screen long enough to exercise tap-to-listen.
  let refinedPatches = 0;
  await page.route(`**/api/snippets/${id}`, async (route) => {
    const req = route.request();
    const isRefinePatch =
      req.method() === "PATCH" && "refined_markdown" in (req.postDataJSON() ?? {});
    if (isRefinePatch && ++refinedPatches === 1) {
      await new Promise((r) => setTimeout(r, 12000));
    }
    await route.fallback();
  });

  await page.goto(`/app/snippets/${id}`);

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

  await page.goto(`/app/snippets/${id}`);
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

  await page.goto(`/app/snippets/${id}`);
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

  await page.goto(`/app/snippets/${id}`);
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

  await page.goto(`/app/snippets/${id}`);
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

  await page.goto(`/app/snippets/${id}`);
  await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello");
  await expect(page.getByTestId("refine-revert")).toBeVisible();
});
