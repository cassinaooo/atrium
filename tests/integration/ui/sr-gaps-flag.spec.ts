import { test, expect } from "./_fixtures";

// The "Screen reader gaps" flag: a Settings → ACCESSIBILITY toggle (on-device /
// localStorage, default OFF) that gates the inter-paragraph silence the TTS
// player injects between paragraphs.
//
// The pure persistence logic is unit-tested in tests/unit/sr-gaps-flag.test.ts,
// and the actual silence-injection gating in tests/unit/audio-engine-gapless.test.ts;
// here we assert the UI contract: the section + toggle render mirroring the
// FEATURES pattern, with the exact label/description, and toggling persists
// across a reload.

test.describe("Settings — ACCESSIBILITY section", () => {
  test("renders an ACCESSIBILITY section with a Screen reader gaps toggle mirroring the FEATURES pattern", async ({
    page,
  }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-accessibility");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Accessibility", { exact: true })).toBeVisible();
    // Row = title + description + on/off switch (the FEATURES row anatomy).
    await expect(section.getByText("Screen reader gaps", { exact: true })).toBeVisible();
    await expect(
      section.getByText(
        "Adds a small silent gap between paragraphs when reading aloud to minimize overlap with accessibility applications"
      )
    ).toBeVisible();
    const toggle = page.getByTestId("accessibility-toggle-sr-gaps");
    await expect(toggle).toBeVisible();
    // Default OFF.
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  test("toggling persists on-device across a reload", async ({ page }) => {
    await page.goto("/app/settings");
    const toggle = page.getByTestId("accessibility-toggle-sr-gaps");

    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // Persisted to localStorage — survives a reload with no Save button.
    await page.reload();
    await expect(page.getByTestId("accessibility-toggle-sr-gaps")).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });
});
