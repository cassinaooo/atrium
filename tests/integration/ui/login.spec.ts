import { test, expect } from "@playwright/test";

test.describe("Login page", () => {
  test("renders the sign-in form with the Google button", async ({ page }) => {
    await page.goto("/login");

    await expect(page.getByRole("heading", { name: "Reader" })).toBeVisible();
    await expect(page.getByText("Your personal reading list")).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
  });

  test("redirects unauthenticated users from / to /login", async ({ page }) => {
    await page.goto("/");
    await page.waitForURL(/\/login/);
    await expect(page).toHaveURL(/\/login/);
  });
});
