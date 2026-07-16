import { test, expect, supaInsert } from "./_fixtures";

// Settings → DISPLAY → Text size: an on-device (localStorage) control that scales the
// passage reading content. The pure persistence + CSS-var logic is unit-tested in
// tests/unit/reader-font.test.ts; here we lock the UI contract:
//   • the DISPLAY section + segmented S/M/L/XL control render (mirroring Features),
//   • the default is Medium,
//   • choosing a size re-scales the passage body AND persists across a reload,
//   • Large reproduces the pre-existing 18px reading size.

async function seedPassage(uid: string) {
  const rows = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Sizing Passage",
      body_markdown:
        "First paragraph to read.\n\nSecond paragraph, a little longer than the first one here.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
  return rows[0].id;
}

// The rendered passage body opts into the size preference via `.reader-prose`.
const readerBodyPx = (page: import("@playwright/test").Page) =>
  page
    .getByTestId("reader-overlay")
    .getByTestId("snippet-rendered")
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

async function openReader(page: import("@playwright/test").Page) {
  await page.goto("/app");
  const card = page.getByTestId("snippet-card-link").first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const overlay = page.getByTestId("reader-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();
}

test.describe("Settings — DISPLAY section", () => {
  test("renders a DISPLAY section with an S/M/L/XL text-size control, default Medium", async ({
    page,
  }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-display");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Display", { exact: true })).toBeVisible();
    // Row = title + description + control (the Features row anatomy).
    await expect(section.getByText("Text size", { exact: true })).toBeVisible();
    await expect(section.getByText("Font size for reading a passage")).toBeVisible();

    // Four discrete steps.
    for (const step of ["small", "medium", "large", "xlarge"]) {
      await expect(section.getByTestId(`font-size-${step}`)).toBeVisible();
    }
    // Default is Medium (the only checked radio on a fresh client).
    await expect(section.getByTestId("font-size-medium")).toHaveAttribute("aria-checked", "true");
    await expect(section.getByTestId("font-size-large")).toHaveAttribute("aria-checked", "false");
  });

  test("choosing a size persists on-device across a reload (no Save button)", async ({ page }) => {
    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();
    await expect(page.getByTestId("font-size-xlarge")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("font-size-medium")).toHaveAttribute("aria-checked", "false");

    await page.reload();
    await expect(page.getByTestId("font-size-xlarge")).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("Passage content scales with the Display setting", () => {
  test("defaults to the Medium (16px) reading size", async ({ page, uid }) => {
    await seedPassage(uid);
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(16, 0);
  });

  test("choosing Small then XL re-scales the passage body, and Large matches the old 18px", async ({
    page,
    uid,
  }) => {
    await seedPassage(uid);

    // Small.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-small").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(14, 0);

    // Extra large — bigger than Small.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(20, 0);

    // Large reproduces the reading size the app had before this control existed.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-large").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(18, 0);
  });

  test("the chosen size still applies after a reload of the reading view", async ({ page, uid }) => {
    const id = await seedPassage(uid);

    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();

    // Deep-link straight to the passage (cold route) — the applier sets the var on boot.
    await page.goto(`/app/passages/${id}`);
    const body = page.getByTestId("snippet-rendered");
    await expect(body).toBeVisible({ timeout: 20_000 });
    expect(await body.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(20, 0);
  });
});
