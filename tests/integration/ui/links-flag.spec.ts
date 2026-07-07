import { test, expect } from "./_fixtures";

// The "Links" feature flag: a Settings → FEATURES toggle (on-device / localStorage,
// default OFF) that gates the link-saving input box at the top of the home screen.
//
// The pure persistence logic is unit-tested in tests/unit/links-flag.test.ts; here
// we assert the UI contract: the section + toggle render matching the Notifications
// pattern, toggling persists across a reload, and the home box appears iff the flag
// is on — while the rest of the home screen is untouched either way.

// Suppress the notification pre-permission explainer so it never overlays the home
// assertions (it surfaces once on Home while permission === "default").
const HIDE_EXPLAINER = `localStorage.setItem("notif.explainer.home.seen", "1");`;
const homeBox = (page: import("@playwright/test").Page) =>
  page.getByPlaceholder(/Paste a link/);

test.describe("Settings — FEATURES section", () => {
  test("renders a FEATURES section with a Links toggle mirroring the Notifications pattern", async ({
    page,
  }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-features");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Features", { exact: true })).toBeVisible();
    // Row = title + description + on/off switch (the Notifications row anatomy).
    await expect(section.getByText("Links", { exact: true })).toBeVisible();
    await expect(
      section.getByText("Enables saving links from the home screen")
    ).toBeVisible();
    const toggle = page.getByTestId("feature-toggle-links");
    await expect(toggle).toBeVisible();
    // Default OFF.
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  test("toggling persists on-device across a reload", async ({ page }) => {
    await page.goto("/app/settings");
    const toggle = page.getByTestId("feature-toggle-links");

    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // Persisted to localStorage — survives a reload with no Save button.
    await page.reload();
    await expect(page.getByTestId("feature-toggle-links")).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });
});

test.describe("Home — link box gated by the flag", () => {
  test("is ABSENT by default (flag OFF) while the rest of home renders", async ({
    page,
    context,
  }) => {
    await context.addInitScript(HIDE_EXPLAINER);
    await page.goto("/app");

    // Prove the home screen actually rendered before asserting the box's absence.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(homeBox(page)).toBeHidden();
  });

  test("is PRESENT once the flag is enabled in Settings", async ({ page, context }) => {
    await context.addInitScript(HIDE_EXPLAINER);

    // Enable via the real Settings toggle, then go home.
    await page.goto("/app/settings");
    await page.getByTestId("feature-toggle-links").click();
    await expect(page.getByTestId("feature-toggle-links")).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await page.goto("/app");
    await expect(homeBox(page)).toBeVisible();
    // Rest of home still there.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
  });
});
