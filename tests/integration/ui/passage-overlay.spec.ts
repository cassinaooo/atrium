import { test, expect, supaInsert } from "./_fixtures";

// The home → passage transition is an INSTANT client overlay (ReaderProvider), not a
// route navigation: tapping a passage renders the reading view from the snippet the home
// list already holds — no server round-trip — while the URL still becomes /snippets/[id]
// (history.pushState) so back / deep-link / share behave. Home stays mounted underneath,
// so backing out is instant too. These lock that behaviour + the deep-link route fallback.
async function seedPassage(uid: string) {
  const rows = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Overlay Passage",
      body_markdown: "First paragraph to read.\n\nSecond paragraph, a little longer than the first.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
  return rows[0].id;
}

test.describe("Instant passage overlay", () => {
  test("tapping a passage opens the reading overlay over the still-mounted home", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");

    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    // The overlay is up, the reading content rendered (computed in-browser), URL updated.
    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();
    // Scope the title to the overlay — the home card underneath still shows it too.
    // (Visible h1, but aria-hidden — the dialog name carries the title for AT,
    // so locate by CSS, not role. See passage-sr.spec.ts.)
    await expect(overlay.locator("h1.read-title")).toHaveText("Overlay Passage");
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/);

    // Proof it's an overlay, NOT a navigation: the home Collection list is STILL mounted
    // underneath (a route change would have unmounted it).
    await expect(page.getByTestId("collection-list")).toBeAttached();
  });

  test("opening lands focus on the Listen button inside a dialog named 'Passage: {title}'", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();

    // The screen-reader handoff is two SHORT utterances: focus starts on Listen
    // (one Enter from narration) and one concise live region confirms which
    // passage — nothing else is auto-read (the gap-1 run-on came from focusing
    // the container, which made Orca read the dialog's entire contents).
    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute("aria-label", "Passage: Overlay Passage");
    await expect(page.getByTestId("snippet-play")).toBeFocused();
    await expect(page.getByTestId("snippet-play")).toHaveAccessibleName("Listen");
    // Identical text to the dialog label (TalkBack reads the label; Orca needs
    // the live region — same words either way).
    await expect(overlay.locator("[role=status]")).toHaveText("Passage: Overlay Passage");
  });

  test("the in-app back button closes the overlay and returns to home (no reload)", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page.getByTestId("reader-overlay")).toBeVisible();

    // Tag the live document so we can prove home was never reloaded on the way back.
    await page.evaluate(() => ((window as unknown as { __kept?: boolean }).__kept = true));

    await page.getByTestId("back-button").click();
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("collection-list")).toBeVisible();
    // Same document (no full navigation) — the marker survived.
    expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
  });

  test("browser Back closes the overlay too", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\//);
    await expect(page.getByTestId("reader-overlay")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
  });

  test("archiving from the overlay drops the passage from the home list", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await expect(page.getByTestId("snippet-card")).toHaveCount(1);

    await page.getByTestId("snippet-card-link").first().click();
    await expect(page.getByTestId("reader-overlay")).toBeVisible();
    await page.getByTestId("snippet-archive").click();

    // Overlay closes back to home, and the archived passage is gone from the live list
    // (the home list never unmounted, so the reader signalled its removal).
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("snippet-card")).toHaveCount(0);
  });

  test("a cold deep-link to /snippets/[id] still renders the reading view (route fallback)", async ({ page, uid }) => {
    const id = await seedPassage(uid);
    await page.goto(`/app/snippets/${id}`);

    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("h1.read-title")).toHaveText("Overlay Passage");
    await expect(page.getByTestId("snippet-play")).toBeVisible();
    // The deep-link header carries the in-app back affordance (its history target
    // depends on how the URL was reached, so we only assert it's present here).
    await expect(page.getByTestId("back-button")).toBeVisible();
  });
});
