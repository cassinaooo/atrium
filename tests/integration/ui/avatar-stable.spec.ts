import { test, expect, supaPatch } from "./_fixtures";

// A sentinel avatar URL we can intercept + count requests for.
const AVATAR_URL = "https://avatar.example.test/me.png";
// 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

// Per-worker isolation (see _fixtures.ts): set THIS worker's avatar; the request
// counting is per-page so the shared sentinel URL is fine across parallel workers.
test.describe("Avatar is stable across tab navigation (no shell remount)", () => {
  test.beforeEach(async ({ uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { avatar_url: AVATAR_URL });
  });
  test.afterEach(async ({ uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { avatar_url: null });
  });

  test("the top-bar avatar never remounts or re-fetches when switching tabs", async ({ page }) => {
    // Dev-mode (`next dev`, which CI also uses) compiles each route's client
    // bundle on its first client-side navigation — several seconds the first
    // time. The loop below self-warms, so give the whole test generous headroom.
    test.setTimeout(180_000);

    // Intercept the avatar image; no-store so a *remount* would force a second
    // fetch — letting us detect a remount by counting requests.
    let avatarRequests = 0;
    await page.route(`**/me.png`, async (route) => {
      avatarRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "Cache-Control": "no-store" },
        body: PNG,
      });
    });

    await page.goto("/app");

    const avatar = page.getByTestId("user-avatar");
    await expect(avatar).toBeVisible({ timeout: 20_000 });
    // The image inside the avatar button should have loaded once.
    await expect(avatar.locator("img")).toHaveCount(1);
    const handle = await avatar.elementHandle();
    if (!handle) throw new Error("avatar handle missing");

    // Navigate the tabs via the in-app links (client-side routing) — NOT
    // page.goto, which is a full document load and would legitimately remount.
    for (const [testid, url] of [
      ["tab-shared", /\/shared$/],
      ["tab-archive", /\/archive$/],
      ["tab-settings", /\/settings$/],
      ["tab-active", /\/app$/],
      ["tab-shared", /\/shared$/],
    ] as const) {
      await page.getByTestId(testid).click();
      await expect(page).toHaveURL(url, { timeout: 30_000 });
      // The header/tabs stay interactive throughout — no skeleton swap of the
      // shell. The avatar must stay visible the whole time (no flash).
      await expect(avatar).toBeVisible();
    }

    // The ORIGINAL avatar DOM node is still connected: the shared (tabs) layout
    // was never torn down, so the shell (and avatar) was never remounted.
    expect(await handle.evaluate((el) => el.isConnected)).toBe(true);

    // And it was fetched exactly once across all five tab switches.
    expect(avatarRequests).toBe(1);
  });
});
