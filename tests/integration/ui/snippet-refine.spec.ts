import { test, expect, supaInsert, supaGet } from "./_fixtures";

// "Refine with LLM" UI flow — lives on the snippet VIEW's Refine tab and
// STREAMS the refined markdown. The refine endpoint is intercepted at the
// browser boundary (page.route fulfills with the full text — the client's
// stream reader receives it as one chunk) so no Gemini runs in CI; the
// route/stream internals are covered by the api + unit suites. The preview
// TTS endpoint is intercepted likewise so no audio synthesis runs.

const BODY = "# Hello\n\nFirst paragraph.\n\nSecond paragraph.";
const REFINED = "Title: Hello\n\nFirst paragraph.\n\nSecond paragraph.";
const FAKE_HASH = "a".repeat(64);

async function seedSnippet(uid: string) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Refinable", body_markdown: BODY, position: 1 },
  ]);
  return row.id;
}

function interceptRefine(page: import("@playwright/test").Page, id: string, body = REFINED) {
  return page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/plain; charset=utf-8",
      headers: { "x-refine-prompt-version": "v2" },
      body,
    });
  });
}

test("refine tab: stream, play a section, accept persists, revert restores", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  await interceptRefine(page, id);

  // Preview TTS: POST returns a canned hash (no real synthesis in CI).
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

  await page.goto(`/snippets/${id}`);

  // The Refine tab hosts the flow.
  await page.getByTestId("view-tab-refine").click();
  await expect(page.getByTestId("refine-run")).toBeVisible();
  await page.getByTestId("refine-instructions").fill("Skip footnotes.");
  await page.getByTestId("refine-run").click();

  // Streamed blocks render; all complete once the stream ends.
  await expect(page.getByTestId("refine-seg-0")).toContainText("Title: Hello");
  await expect(page.getByTestId("refine-seg-2")).toContainText("Second paragraph.");

  // Tap a section -> preview TTS POST carries that section's spoken text.
  await page.getByTestId("refine-seg-1").click();
  await expect.poll(() => previewPosted).toContain("First paragraph.");

  // Accept -> persisted; Read tab re-renders from the refined version.
  const patchDone = page.waitForResponse(
    (r) => r.url().includes(`/api/snippets/${id}`) && r.request().method() === "PATCH"
  );
  await page.getByTestId("refine-accept").click();
  await patchDone;

  const [accepted] = await supaGet<{
    refined_markdown: string | null;
    refine_prompt_version: string | null;
    body_markdown: string;
  }>("snippets", `id=eq.${id}&select=refined_markdown,refine_prompt_version,body_markdown`);
  expect(accepted.refined_markdown).toBe(REFINED);
  expect(accepted.refine_prompt_version).toBe("v2");
  expect(accepted.body_markdown).toBe(BODY); // canonical body untouched

  // The active-refinement banner with Revert appears; revert -> original.
  await expect(page.getByTestId("refine-revert")).toBeVisible();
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
  await expect(page.getByTestId("refine-run")).toBeVisible();
});

test("discarding a streamed preview persists nothing", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  await interceptRefine(page, id);

  await page.goto(`/snippets/${id}`);
  await page.getByTestId("view-tab-refine").click();
  await page.getByTestId("refine-run").click();
  await expect(page.getByTestId("refine-seg-0")).toBeVisible();

  await page.getByTestId("refine-discard").click();
  await expect(page.getByTestId("refine-run")).toBeVisible();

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
  await page.getByTestId("view-tab-refine").click();
  await page.getByTestId("refine-run").click();

  await expect(page.getByText("Refinement failed. Try again.")).toBeVisible();
  const [row] = await supaGet<{ refined_markdown: string | null }>(
    "snippets",
    `id=eq.${id}&select=refined_markdown`
  );
  expect(row.refined_markdown).toBeNull();
});

test("a waiting indicator shows immediately (no dead air) and Cancel aborts cleanly", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  // Delay the fulfill to simulate the real gap before Gemini's first chunk
  // (the model reads the whole document before emitting anything).
  await page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.fulfill({
      status: 200,
      contentType: "text/plain; charset=utf-8",
      headers: { "x-refine-prompt-version": "v2" },
      body: REFINED,
    });
  });

  await page.goto(`/snippets/${id}`);
  await page.getByTestId("view-tab-refine").click();
  await page.getByTestId("refine-run").click();

  // Previously the button vanished into nothing here. Now: spinner + message.
  await expect(page.getByTestId("refine-waiting")).toBeVisible();

  // Cancel during the gap -> back to the start, no error, nothing persisted.
  await page.getByTestId("refine-stop").click();
  await expect(page.getByTestId("refine-run")).toBeVisible();
  await expect(page.getByText("Refinement failed")).not.toBeVisible();

  const [row] = await supaGet<{ refined_markdown: string | null }>(
    "snippets",
    `id=eq.${id}&select=refined_markdown`
  );
  expect(row.refined_markdown).toBeNull();
});

test("Refine further re-runs on the previous output with new instructions", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  const bodies: { base_text?: string; instructions?: string }[] = [];
  await page.route(`**/api/snippets/${id}/refine`, async (route) => {
    bodies.push(route.request().postDataJSON() as { base_text?: string });
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { "x-refine-prompt-version": "v2" },
      body: bodies.length === 1 ? REFINED : REFINED.replace("Title:", "Heading:"),
    });
  });

  await page.goto(`/snippets/${id}`);
  await page.getByTestId("view-tab-refine").click();
  await page.getByTestId("refine-run").click();
  await expect(page.getByTestId("refine-seg-0")).toContainText("Title: Hello");

  // Iterate: new instructions, re-run on the PREVIOUS output.
  await page.getByTestId("refine-iterate-instructions").fill("Use 'Heading' instead.");
  await page.getByTestId("refine-iterate").click();
  await expect(page.getByTestId("refine-seg-0")).toContainText("Heading: Hello");

  expect(bodies[0].base_text).toBeUndefined(); // first run: canonical body
  expect(bodies[1].base_text).toBe(REFINED);   // iteration: previous output
  expect(bodies[1].instructions).toBe("Use 'Heading' instead.");
});

test("the Read tab renders the refined version when one is active", async ({ page, uid }) => {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Already refined",
      body_markdown: BODY,
      refined_markdown: REFINED,
      refine_prompt_version: "v2",
      position: 1,
    },
  ]);

  await page.goto(`/snippets/${row.id}`);
  await expect(page.getByTestId("snippet-rendered")).toContainText("Title: Hello");
});
