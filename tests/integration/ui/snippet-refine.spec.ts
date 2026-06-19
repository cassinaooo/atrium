import { test, expect, supaInsert, supaGet } from "./_fixtures";

// "Refine with LLM" — dissolved INTO the reading view (no tabs): ✨ Refine
// streams the refined markdown inline in the reading layout, AUTO-APPLIES on
// completion (persists refined_markdown; body_markdown untouched), and the
// banner offers instant lossless Revert + "Refine further". The refine
// endpoint is intercepted at the browser boundary (no Gemini in CI); preview
// TTS likewise (no synthesis in CI).

// Each refined section must clear the ~30s paragraph-coalescing floor or the three
// would merge into one streamed segment (this test taps refine-seg-1 / -2).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the section past the coalescing floor so it stays its own segment. ".repeat(6);
const BODY = "# Hello\n\nFirst paragraph.\n\nSecond paragraph.";
const REFINED = `${longPara("Title: Hello")}\n\n${longPara("First paragraph.")}\n\n${longPara("Second paragraph.")}`;
const FAKE_HASH = "a".repeat(64);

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

test("refine streams inline, auto-applies, and revert restores the original", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  await interceptRefine(page, id);

  // Preview TTS: canned hash, and capture what was posted.
  let previewPosted: string | null = null;
  await page.route("**/api/tts/preview", async (route) => {
    if (route.request().method() === "POST") {
      previewPosted = (route.request().postDataJSON() as { text: string }).text;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ v: FAKE_HASH }),
      });
    } else {
      await route.continue();
    }
  });

  // Delay ONLY the first PATCH (the auto-apply) so the streamed view stays up
  // long enough to exercise tap-to-listen; revert's PATCH goes straight through.
  let patchCount = 0;
  await page.route(`**/api/snippets/${id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++patchCount === 1) {
      await new Promise((r) => setTimeout(r, 4000));
    }
    await route.fallback();
  });

  await page.goto(`/snippets/${id}`);

  // No tabs anymore — the ✨ action sits next to Edit.
  await page.getByTestId("snippet-refine").click();
  await page.getByTestId("refine-instructions").fill("Skip footnotes.");
  await page.getByTestId("refine-run").click();

  // Streamed sections render inline in the reading layout; assert + tap
  // INSIDE the delayed-apply window (after it, the server view takes over).
  await expect(page.getByTestId("refine-seg-0")).toContainText("Title: Hello");
  await expect(page.getByTestId("refine-seg-2")).toContainText("Second paragraph.");
  await page.getByTestId("refine-seg-1").click();
  await expect.poll(() => previewPosted).toContain("First paragraph.");

  // AUTO-APPLY: persisted without any Accept step…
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
  const [accepted] = await supaGet<{
    refine_prompt_version: string | null;
    body_markdown: string;
  }>("snippets", `id=eq.${id}&select=refine_prompt_version,body_markdown`);
  expect(accepted.refine_prompt_version).toBe("v2");
  expect(accepted.body_markdown).toBe(BODY); // canonical body untouched

  // …and the standard reading view takes over with the refined text + banner.
  await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello", {
    timeout: 30_000, // auto-apply PATCH + router.refresh under parallel-worker load
  });
  await expect(page.getByTestId("refine-revert")).toBeVisible();

  // Revert -> original text everywhere, banner gone.
  const revertDone = page.waitForResponse(
    (r) => r.url().includes(`/api/snippets/${id}`) && r.request().method() === "PATCH"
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

  await page.goto(`/snippets/${id}`);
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

  await page.goto(`/snippets/${id}`);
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

  await page.goto(`/snippets/${id}`);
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

  await page.goto(`/snippets/${id}`);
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

  await page.goto(`/snippets/${id}`);
  await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello");
  await expect(page.getByTestId("refine-revert")).toBeVisible();
});
