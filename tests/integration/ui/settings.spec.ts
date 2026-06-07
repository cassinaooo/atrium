import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
function supaHeaders() {
  return { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };
}
async function setName(name: string) {
  const res = await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user`, {
    method: "PATCH",
    headers: { ...supaHeaders(), Prefer: "return=representation" },
    body: JSON.stringify({ name }),
  });
  // PostgREST returns 2xx with ZERO rows affected on a bad key / missing row, so the
  // old fire-and-forget could leave the test running on unseeded state. Assert a row
  // was actually updated.
  if (!res.ok) throw new Error(`setName PATCH failed: ${res.status}`);
  const rows = (await res.json()) as unknown[];
  if (rows.length === 0) throw new Error("setName updated 0 rows — test-user missing?");
}

test.describe.configure({ mode: "serial" });

test.describe("User menu + Settings", () => {
  test.beforeEach(async () => {
    await setName("Test User");
  });

  test("avatar opens a menu with Settings and Sign off", async ({ page }) => {
    await page.goto("/");
    await page.click('[data-testid="user-avatar"]');
    const menu = page.locator('[data-testid="user-menu"]');
    await expect(menu).toBeVisible();
    await expect(page.locator('[data-testid="menu-settings"]')).toBeVisible();
    await expect(page.locator('[data-testid="menu-signout"]')).toBeVisible();
  });

  test("menu → Settings navigates to the Profile section", async ({ page }) => {
    await page.goto("/");
    await page.click('[data-testid="user-avatar"]');
    await page.click('[data-testid="menu-settings"]');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator('[data-testid="settings-section-profile"]')).toBeVisible();
  });

  test("changing the display name persists", async ({ page }) => {
    await page.goto("/settings");
    const input = page.locator('[data-testid="profile-name-input"]');
    await expect(input).toHaveValue("Test User");

    await input.fill("Roberta Jones");
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/api/profile") && r.request().method() === "PATCH" && r.ok(),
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
