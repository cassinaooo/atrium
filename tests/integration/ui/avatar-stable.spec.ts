import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so we can seed the test user's avatar over the REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };

// A sentinel avatar URL we can intercept + count requests for.
const AVATAR_URL = "https://avatar.example.test/me.png";
// 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

async function setAvatar(url: string | null) {
  await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user`, {
    method: "PATCH",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify({ avatar_url: url }),
  });
}

test.describe.configure({ mode: "serial" });

test.describe("Avatar is stable across tab navigation (no shell remount)", () => {
  test.beforeAll(async () => {
    await setAvatar(AVATAR_URL);
  });
  test.afterAll(async () => {
    await setAvatar(null);
  });

  test("the top-bar avatar never remounts or re-fetches when switching tabs", async ({ page }) => {
    // Dev-mode (`next dev`, which CI also uses) compiles each route's client
    // bundle on its first client-side navigation — several seconds the first
    // time. The loop below self-warms, so give the whole test generous headroom.
    test.setTimeout(180_000);

    // Intercept the avatar image; no-store so a *remount* would force a second
    // fetch — letting us detect a remount by counting requests.
    let avatarRequests = 0;
    await page.route(`**/me.png`, async (route) => {
      avatarRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "Cache-Control": "no-store" },
        body: PNG,
      });
    });

    await page.goto("/");

    const avatar = page.getByTestId("user-avatar");
    await expect(avatar).toBeVisible({ timeout: 20_000 });
    // The image inside the avatar button should have loaded once.
    await expect(avatar.locator("img")).toHaveCount(1);
    const handle = await avatar.elementHandle();
    if (!handle) throw new Error("avatar handle missing");

    // Navigate the tabs via the in-app links (client-side routing) — NOT
    // page.goto, which is a full document load and would legitimately remount.
    for (const [testid, url] of [
      ["tab-snippets", /\/snippets$/],
      ["tab-archive", /\/archive$/],
      ["tab-shared", /\/shared$/],
      ["tab-active", /\/$/],
      ["tab-snippets", /\/snippets$/],
    ] as const) {
      await page.getByTestId(testid).click();
      await expect(page).toHaveURL(url, { timeout: 30_000 });
      // The header/tabs stay interactive throughout — no skeleton swap of the
      // shell. The avatar must stay visible the whole time (no flash).
      await expect(avatar).toBeVisible();
    }

    // The ORIGINAL avatar DOM node is still connected: the shared (tabs) layout
    // was never torn down, so the shell (and avatar) was never remounted.
    expect(await handle.evaluate((el) => el.isConnected)).toBe(true);

    // And it was fetched exactly once across all five tab switches.
    expect(avatarRequests).toBe(1);
  });
});
