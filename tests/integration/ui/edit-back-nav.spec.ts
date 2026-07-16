import { test, expect, supaInsert } from "./_fixtures";

// Regression: after tapping the pencil/edit icon the user could no longer get
// back to a previous screen. On an installed iOS PWA (standalone, no browser
// chrome) the header `‹` is the ONLY back affordance, so detail pages that
// render <AppHeader/> without the `back` prop trap the user. The view page had
// the button; the edit / new / settings pages did not. See AppHeader.tsx +
// (tabs)/layout.tsx ("…render their own <AppHeader back/> with no MainNav").

async function seedSnippet(uid: string): Promise<string> {
  const rows = (await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Back Nav Snippet",
      body_markdown: "Para one.\n\nPara two.",
      position: 1,
    },
  ])) as { id: string }[];
  return rows[0].id;
}

test.describe("Back navigation from detail screens", () => {
  test("back works after entering edit mode via the pencil icon", async ({
    page,
    uid,
  }) => {
    const id = await seedSnippet(uid);

    // Real flow: list → snippet view → edit, so history mirrors the user's.
    await page.goto("/app/snippets");
    await page.getByText("Back Nav Snippet").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}$`), {
      timeout: 20_000,
    });

    // View has a working back button.
    await expect(page.getByTestId("back-button")).toBeVisible();

    // Enter edit mode via the pencil. (Generous timeout: in dev the edit route
    // compiles on first hit — a known cold-compile delay, not the bug.)
    await page.getByTestId("snippet-edit-button").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}/edit$`), {
      timeout: 20_000,
    });
    await expect(page.getByTestId("snippet-body-input")).toBeVisible();

    // THE BUG: the edit screen must still offer a back affordance.
    await expect(page.getByTestId("back-button")).toBeVisible();

    // And it must actually navigate back to the snippet view.
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}$`), {
      timeout: 20_000,
    });

    // From the view, back again returns to the main list — the user's goal.
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
  });

  test("new-snippet screen has a back affordance", async ({ page }) => {
    await page.goto("/app/snippets");
    await page.goto("/app/passages/new");
    await expect(page.getByTestId("snippet-body-input")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("back-button")).toBeVisible();
  });

  // Settings is now a PRIMARY bottom-nav tab (not a detail screen), so it doesn't
  // need a back button — the bottom nav is always present to move away from it.
  test("settings is a primary tab with the bottom nav (not a back-trap)", async ({ page }) => {
    await page.goto("/app/settings");
    await expect(page.getByTestId("settings-title")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("tab-settings")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("tab-active")).toBeVisible();
  });
});
