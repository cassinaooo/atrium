import { test, expect, supaInsert } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function seedSnippet(uid: string) {
  await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Edge Padding Snippet",
      body_markdown: "First paragraph for playback.\n\nSecond paragraph for playback.",
      position: 1,
      archival_status: "active",
    },
  ]);
}

// Minimum horizontal clearance (px) we require between an edge-anchored
// interactive control and the screen edge. Matches the 1rem fixed floor of the
// `max(1rem, env(safe-area-inset-*))` padding (safe-area insets are 0 in
// headless Chromium, so this checks the floor; the inset adds more on device).
const MIN_EDGE_GAP = 14;

// iPhone-ish portrait width to mimic the rounded-corner device.
test.use({ viewport: { width: 390, height: 844 } });

test.describe("Edge padding / safe-area for interactive controls", () => {
  test.beforeEach(async ({ uid }) => {
    await seedSnippet(uid);
  });

  test("the viewport opts into safe-area insets (viewport-fit=cover)", async ({ page }) => {
    await page.goto("/app");
    const content = await page
      .locator('meta[name="viewport"]')
      .getAttribute("content");
    expect(content ?? "").toContain("viewport-fit=cover");
  });

  test("the snippet Play button clears the right screen edge", async ({ page, viewport }) => {
    await page.goto("/app/snippets");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 30_000 });

    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    const box = await play.boundingBox();
    expect(box).not.toBeNull();
    // Right edge sits at least MIN_EDGE_GAP px in from the screen's right edge.
    expect(viewport!.width - (box!.x + box!.width)).toBeGreaterThanOrEqual(MIN_EDGE_GAP);
  });

  test("the MiniPlayer play button clears the left screen edge (rounded corner)", async ({ page }) => {
    await page.goto("/app/snippets");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 30_000 });

    // Enqueue playback so the MiniPlayer mounts (no real audio needed).
    await page.getByTestId("snippet-play").click();
    const miniPlay = page.getByTestId("mini-play");
    await expect(miniPlay).toBeVisible({ timeout: 10_000 });

    const box = await miniPlay.boundingBox();
    expect(box).not.toBeNull();
    // Left edge sits at least MIN_EDGE_GAP px in from the screen's left edge,
    // so the button isn't tucked under the rounded bottom-left corner.
    expect(box!.x).toBeGreaterThanOrEqual(MIN_EDGE_GAP);
  });
});
