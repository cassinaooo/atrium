import { test, expect, supaPatch } from "./_fixtures";

// Per-worker isolation (see _fixtures.ts): each test mutates its OWN worker user, so
// the profile-name flow is collision-free. The fixture wipes items/snippets but not
// the users row, so beforeEach resets this worker's name to a known value.
async function setName(uid: string, name: string) {
  // PostgREST returns 2xx with ZERO rows affected on a missing row, so assert one
  // was actually updated rather than running on unseeded state.
  const rows = await supaPatch("users", `id=eq.${uid}`, { name });
  if (rows.length === 0) throw new Error(`setName updated 0 rows — ${uid} missing?`);
}

test.describe("User menu + Settings", () => {
  test.beforeEach(async ({ uid }) => {
    await setName(uid, "Test User");
  });

  test("avatar opens a menu with Settings and Sign off", async ({ page }) => {
    await page.goto("/app");
    await page.click('[data-testid="user-avatar"]');
    const menu = page.locator('[data-testid="user-menu"]');
    await expect(menu).toBeVisible();
    await expect(page.locator('[data-testid="menu-settings"]')).toBeVisible();
    await expect(page.locator('[data-testid="menu-signout"]')).toBeVisible();
  });

  test("menu → Settings navigates to the Profile section", async ({ page }) => {
    await page.goto("/app");
    await page.click('[data-testid="user-avatar"]');
    await page.click('[data-testid="menu-settings"]');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator('[data-testid="settings-section-profile"]')).toBeVisible();
  });

  test("changing the display name persists", async ({ page }) => {
    await page.goto("/app/settings");
    const input = page.locator('[data-testid="profile-name-input"]');
    await expect(input).toHaveValue("Test User");

    await input.fill("Roberta Jones");
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/profile") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await page.click('[data-testid="profile-save"]');
    await saved;
    await expect(page.locator('[data-testid="profile-saved"]')).toBeVisible({ timeout: 4_000 });

    // Survives a reload.
    await page.reload();
    await expect(page.locator('[data-testid="profile-name-input"]')).toHaveValue("Roberta Jones");
  });
});
