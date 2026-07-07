import { test, expect } from "@playwright/test";

// These tests verify the unauthenticated state — they're meaningless against
// a server running with DISABLE_AUTH=true (the bypass turns every visitor into
// a valid session, so /login redirects away and / never redirects to /login).
// We probe /api/items: 401 ⇒ auth is live, 200 ⇒ DISABLE_AUTH is on.
test.beforeAll(async ({ request }) => {
  const res = await request.get("/app/api/items");
  test.skip(
    res.status() === 200,
    "Server is running with DISABLE_AUTH=true; login tests are not applicable",
  );
});

test.describe("Login page", () => {
  test("renders the sign-in form with the Google button", async ({ page }) => {
    await page.goto("/app/login");

    await expect(page.getByText("Atrium", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /A quiet place to read/i })).toBeVisible();
    await expect(page.getByText(/Save what you mean to read/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
  });

  test("redirects unauthenticated users from / to /login", async ({ page }) => {
    await page.goto("/app");
    await page.waitForURL(/\/login/);
    await expect(page).toHaveURL(/\/login/);
  });
});
