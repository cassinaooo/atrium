import { test, expect, supaInsert, supaGet } from "./_fixtures";

// "Refine with LLM" UI flow. The refine endpoint is intercepted at the browser
// boundary (page.route) so no real Gemini call happens — the route's own
// behavior is covered by tests/integration/api/snippet-refine.test.ts; THIS
// spec covers the editor flow: button -> modal -> preview -> accept persists /
// discard doesn't -> revert restores the original.

const BODY = "# Hello\n\nSome body text.";
const REFINED = "Title: Hello\n\nSome body text.";

async function seedSnippet(uid: string) {
  const [row] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Refinable", body_markdown: BODY, position: 1 },
  ]);
  return row.id;
}

test("refine flow: preview, accept, persisted + active; revert restores", async ({ page, uid }) => {
  const id = await seedSnippet(uid);

  // Canned model response — the UI flow under test starts at the route boundary.
  await page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ refined_markdown: REFINED, prompt_version: "v1" }),
    });
  });

  // Pre-warm the view route: its first-ever hit makes `next dev` compile it
  // on demand, and the HMR reload that follows aborts an in-flight goto
  // (ERR_ABORTED) — the known dev cold-compile flake. Prod/CI is unaffected.
  await page.goto(`/snippets/${id}`);

  await page.goto(`/snippets/${id}/edit`);

  // The refine entry point lives on the Speech tab.
  await page.getByTestId("format-speech").click();
  await expect(page.getByTestId("snippet-refine")).toBeVisible();
  await page.getByTestId("snippet-refine").click();

  // Modal: add a custom instruction, run, preview appears.
  await page.getByTestId("refine-instructions").fill("Skip footnotes.");
  await page.getByTestId("refine-run").click();
  await expect(page.getByTestId("refine-preview")).toContainText("Title: Hello");

  // Accept -> persisted (PATCH) and the refined banner replaces the button.
  const patchDone = page.waitForResponse(
    (r) => r.url().includes(`/api/snippets/${id}`) && r.request().method() === "PATCH"
  );
  await page.getByTestId("refine-accept").click();
  await patchDone;
  await expect(page.getByTestId("refine-revert")).toBeVisible();

  const [accepted] = await supaGet<{
    refined_markdown: string | null;
    refine_prompt_version: string | null;
    body_markdown: string;
  }>("snippets", `id=eq.${id}&select=refined_markdown,refine_prompt_version,body_markdown`);
  expect(accepted.refined_markdown).toBe(REFINED);
  expect(accepted.refine_prompt_version).toBe("v1");
  expect(accepted.body_markdown).toBe(BODY); // canonical body untouched

  // The Speech panel now derives the spoken text from the refined markdown.
  await expect(page.getByTestId("snippet-speech-input")).toHaveValue(/Title: Hello/);

  // The reading view renders the refined version (display + audio share it).
  await page.goto(`/snippets/${id}`);
  await expect(page.getByText("Title: Hello")).toBeVisible();

  // Revert -> original everywhere.
  await page.goto(`/snippets/${id}/edit`);
  await page.getByTestId("format-speech").click();
  const revertDone = page.waitForResponse(
    (r) => r.url().includes(`/api/snippets/${id}`) && r.request().method() === "PATCH"
  );
  await page.getByTestId("refine-revert").click();
  await revertDone;
  await expect(page.getByTestId("snippet-refine")).toBeVisible();

  const [reverted] = await supaGet<{ refined_markdown: string | null }>(
    "snippets",
    `id=eq.${id}&select=refined_markdown`
  );
  expect(reverted.refined_markdown).toBeNull();
});

test("discarding a preview persists nothing", async ({ page, uid }) => {
  const id = await seedSnippet(uid);
  await page.route(`**/api/snippets/${id}/refine`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ refined_markdown: REFINED, prompt_version: "v1" }),
    });
  });

  await page.goto(`/snippets/${id}/edit`);
  await page.getByTestId("format-speech").click();
  await page.getByTestId("snippet-refine").click();
  await page.getByTestId("refine-run").click();
  await expect(page.getByTestId("refine-preview")).toBeVisible();

  await page.getByTestId("refine-discard").click();
  // Back to the instructions step; close out entirely.
  await page.getByTestId("refine-cancel").click();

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

  await page.goto(`/snippets/${id}/edit`);
  await page.getByTestId("format-speech").click();
  await page.getByTestId("snippet-refine").click();
  await page.getByTestId("refine-run").click();

  await expect(page.getByText("Refinement failed. Try again.")).toBeVisible();
  const [row] = await supaGet<{ refined_markdown: string | null }>(
    "snippets",
    `id=eq.${id}&select=refined_markdown`
  );
  expect(row.refined_markdown).toBeNull();
});
