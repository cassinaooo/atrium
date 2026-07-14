import { test, expect } from "./_fixtures";

// The legal documents are PUBLIC routes in the app (/app/privacy, /app/terms) and
// must be reachable, and the login + settings surfaces must link them. Google's
// OAuth consent requires a reachable, linked Privacy Policy.
//
// NOTE on the login screen: the UI suite runs with DISABLE_AUTH=true, which stubs a
// signed-in user, so /app/login redirects to home and can't be rendered here. The
// login-page legal links are guarded structurally in tests/unit/legal.test.ts, and
// verified visually on the preview deploy. This spec covers the doc pages + the
// authenticated Settings surfacing + the delete-account control.

test.describe("legal documents", () => {
  test("Privacy Policy is reachable and grounded in the real system", async ({ page }) => {
    await page.goto("/app/privacy");
    await expect(page.getByRole("heading", { name: /Privacy Policy/i })).toBeVisible();
    // Contact + LGPD framing + the real subprocessors. `.first()` — several of
    // these appear more than once in the document (strict mode otherwise fails).
    await expect(page.getByText("privacy@atriumreader.com").first()).toBeVisible();
    await expect(page.getByText(/LGPD/).first()).toBeVisible();
    await expect(page.getByText(/Google/).first()).toBeVisible();
    await expect(page.getByText(/PostHog/).first()).toBeVisible();
    await expect(page.getByText(/Sentry/).first()).toBeVisible();
  });

  test("Terms of Service is reachable", async ({ page }) => {
    await page.goto("/app/terms");
    await expect(page.getByRole("heading", { name: /Terms of Service/i })).toBeVisible();
    // Brazil governing law.
    await expect(page.getByText(/Brazil/)).toBeVisible();
  });
});

test.describe("Settings surfaces the legal documents and account deletion", () => {
  test("links Privacy Policy and Terms from Settings", async ({ page }) => {
    await page.goto("/app/settings");
    const privacy = page.getByRole("link", { name: /Privacy Policy/i });
    const terms = page.getByRole("link", { name: /Terms of Service/i });
    await expect(privacy).toBeVisible();
    await expect(terms).toBeVisible();
    await expect(privacy).toHaveAttribute("href", /\/privacy$/);
    await expect(terms).toHaveAttribute("href", /\/terms$/);
  });

  test("offers a self-serve delete-account control gated behind a confirm", async ({ page }) => {
    await page.goto("/app/settings");
    const del = page.getByTestId("settings-delete-account");
    await expect(del).toBeVisible();
    // Opening it must ask for confirmation before doing anything destructive.
    // Cancel here — we must NOT delete this worker's shared seed user (later specs
    // in this worker depend on it). Real deletion is covered by the mocked API test.
    await del.click();
    // The shared confirm modal is an alertdialog (see ConfirmDialog).
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("role", "alertdialog");
    await expect(
      dialog.getByText(/permanent|cannot be undone|delete/i).first(),
    ).toBeVisible();
    await dialog.getByTestId("confirm-dialog-cancel").click();
    await expect(dialog).toBeHidden();
  });
});
