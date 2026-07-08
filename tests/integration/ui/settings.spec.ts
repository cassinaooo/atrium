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

test.describe("Settings", () => {
  test.beforeEach(async ({ uid }) => {
    await setName(uid, "Test User");
  });

  test("Settings is reachable from the bottom nav (no avatar menu needed)", async ({ page }) => {
    await page.goto("/app");
    // The account avatar / user menu has been removed — Settings is a primary tab.
    // Wait for the always-present bottom nav, NOT the collection list (this worker's
    // collection is empty, so the list renders its empty state with no testid).
    const settingsTab = page.getByTestId("tab-settings");
    await expect(settingsTab).toBeVisible({ timeout: 20_000 });
    await settingsTab.click();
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

  test("Sign off lives in Settings, as the last item", async ({ page }) => {
    await page.goto("/app/settings");
    const signOut = page.getByTestId("settings-signout");
    await expect(signOut).toBeVisible();
    await expect(signOut).toHaveAccessibleName(/sign off/i);

    // It's the last actionable control on the page (bottom of the settings list).
    const controls = page.locator("main button, main [role=button]");
    await expect(controls.last()).toHaveAttribute("data-testid", "settings-signout");
  });
});
