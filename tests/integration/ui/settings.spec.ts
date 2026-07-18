import { test, expect, supaPatch, supaGet } from "./_fixtures";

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
    // Start each test from the default voice, and (crucially) reset AFTER so a
    // voice change here doesn't leak to later specs sharing this worker's user
    // (their app would then load a non-default voice + `&voice=` audio URLs).
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "Orion" });
  });
  test.afterEach(async ({ uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "Orion" });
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

  test("Text to speech section offers the Male/Orion + Female/Flare voices", async ({ page }) => {
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-tts");
    await expect(section).toBeVisible();
    await expect(section.getByTestId("tts-voice-Orion")).toBeVisible();
    await expect(section.getByTestId("tts-voice-Flare")).toBeVisible();
    await expect(section.getByText("Male", { exact: true })).toBeVisible();
    await expect(section.getByText("Female", { exact: true })).toBeVisible();
    await expect(section.getByText("Orion", { exact: true })).toBeVisible();
    await expect(section.getByText("Flare", { exact: true })).toBeVisible();
  });

  test("selecting a voice persists server-side (survives a reload / another session)", async ({ page, uid }) => {
    // Reset THIS worker's voice to the default first (isolation: a prior run may have set it).
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "Orion" });

    await page.goto("/app/settings");
    const orion = page.getByTestId("tts-voice-Orion");
    const flare = page.getByTestId("tts-voice-Flare");
    await expect(orion).toHaveAttribute("aria-checked", "true"); // default
    await expect(flare).toHaveAttribute("aria-checked", "false");

    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/profile") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await flare.click();
    await saved;
    await expect(page.getByTestId("tts-saved")).toBeVisible({ timeout: 4_000 });
    await expect(flare).toHaveAttribute("aria-checked", "true");

    // Server-side: the users row now holds the new voice (this is what syncs across devices).
    const rows = await supaGet<{ tts_voice: string }>("users", `id=eq.${uid}&select=tts_voice`);
    expect(rows[0]?.tts_voice).toBe("Flare");

    // Survives a reload — the section is server-rendered from the DB row, so a fresh
    // load (≈ a different device/session) shows Flare selected.
    await page.reload();
    await expect(page.getByTestId("tts-voice-Flare")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("tts-voice-Orion")).toHaveAttribute("aria-checked", "false");
  });

  test("Sign off and Delete account are the terminal Account actions", async ({ page }) => {
    await page.goto("/app/settings");
    const signOut = page.getByTestId("settings-signout");
    await expect(signOut).toBeVisible();
    await expect(signOut).toHaveAccessibleName(/sign off/i);

    // The Account actions close the settings list: Sign off, then Delete account
    // as the very last control — the most destructive action, danger-zone-last
    // convention. See DeleteAccountButton + the Privacy Policy's deletion right.
    const controls = page.locator("main button, main [role=button]");
    // Sections render progressively — anchor on the LAST control being visible
    // before snapshotting the count, or the count races the Account section.
    await expect(page.getByTestId("settings-delete-account")).toBeVisible();
    const count = await controls.count();
    await expect(controls.last()).toHaveAttribute("data-testid", "settings-delete-account");
    await expect(controls.nth(count - 2)).toHaveAttribute("data-testid", "settings-signout");
  });
});
