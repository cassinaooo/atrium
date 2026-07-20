// Route semantics after the branding pass: passages live at /passages (short
// alias /p, accepting short_id or uuid), the inbox at /inbox (short alias /i),
// and the legacy /snippets + /shared URLs redirect into the new ones so old
// links and bookmarks keep working.
import { test, expect, supaInsert } from "./_fixtures";

test("legacy /snippets/[id] redirects to /passages/[id] and renders", async ({ page, uid }) => {
  const [snip] = await supaInsert<{ id: string }>("snippets", [
    { user_id: uid, title: "Alias Passage", body_markdown: "One.\n\nTwo." },
  ]);

  await page.goto(`/app/snippets/${snip.id}`);
  await expect(page).toHaveURL(new RegExp(`/app/passages/${snip.id}`));
  await expect(page.getByText("Alias Passage").first()).toBeVisible();
});

test("/p/<short_id> opens the passage", async ({ page, uid }) => {
  const shortId = `st${Date.now().toString(36)}`;
  await supaInsert("snippets", [
    { user_id: uid, title: "Short Link Passage", body_markdown: "Body.", short_id: shortId },
  ]);

  await page.goto(`/app/p/${shortId}`);
  await expect(page.getByText("Short Link Passage").first()).toBeVisible();
});

test("new passages get a short_id minted at create", async ({ page, uid }) => {
  void uid; // clean slate
  await page.goto("/app/");
  const res = await page.request.post("/app/api/snippets", {
    data: { title: "Minted", body_markdown: "Hello." },
  });
  expect(res.ok()).toBeTruthy();
  const { snippet } = await res.json();
  expect(snippet.short_id).toMatch(/^[a-zA-Z0-9_-]{5,}$/);
});

test("legacy /shared redirects to /inbox; /i is the shorthand", async ({ page }) => {
  await page.goto("/app/shared");
  await expect(page).toHaveURL(/\/app\/inbox$/);
  await expect(page.getByTestId("tab-shared")).toBeVisible();

  await page.goto("/app/i");
  await expect(page).toHaveURL(/\/app\/inbox$/);
});

test("bottom-nav Inbox tab points at /inbox", async ({ page }) => {
  await page.goto("/app/");
  await page.getByTestId("tab-shared").click();
  await expect(page).toHaveURL(/\/app\/inbox$/);
});
