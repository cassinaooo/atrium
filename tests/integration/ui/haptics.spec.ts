// Regression for the global "hard on every state-changing tap" haptic
// (src/lib/haptics.ts + HapticsProvider), which fires on `click` (the landed tap),
// not first contact. navigator.vibrate is Android-only and a no-op in headless
// Chromium, so we STUB it (addInitScript, before any app code) to record every pulse
// into sessionStorage — which survives client navigations — then assert real taps on
// a card, a button, a menu item and a nav tab buzz, and that a plain
// (non-interactive) element does NOT.
import { test, expect, supaInsert } from "./_fixtures";

const HARD_MS = 8;

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    const KEY = "__vibes";
    // @ts-expect-error – overriding the (possibly absent) vibrate for the test.
    navigator.vibrate = (ms: number) => {
      const prev = JSON.parse(sessionStorage.getItem(KEY) || "[]");
      prev.push(ms);
      sessionStorage.setItem(KEY, JSON.stringify(prev));
      return true;
    };
  });
});

async function vibes(page: import("@playwright/test").Page): Promise<number[]> {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem("__vibes") || "[]"));
}
async function clearVibes(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(() => sessionStorage.setItem("__vibes", "[]"));
}

test("a hard buzz fires on a card tap, a button, a menu item and a nav tab — not on inert DOM", async ({
  page,
  uid,
}) => {
  await supaInsert("items", [
    {
      user_id: uid,
      type: "link",
      title: "Haptic Article",
      url: "https://example.com",
      position: 1,
      collection_position: 1,
      is_read: false,
      archival_status: "active",
    },
  ]);
  await page.goto("/app");
  await expect(page.getByText("Haptic Article")).toBeVisible();
  await clearVibes(page);

  // 1. Tap the card (role="link"). An article opens in a NEW tab, so this page stays.
  await page.getByRole("link", { name: /Article: Haptic Article/ }).click();
  expect(await vibes(page)).toContain(HARD_MS);
  await clearVibes(page);

  // 2. Tap a real <button> — the 3-dots context-menu trigger.
  await page.getByTestId("card-menu-button").click();
  expect(await vibes(page)).toContain(HARD_MS);
  await clearVibes(page);

  // 3. Tap an item INSIDE the menu (role="menuitem").
  await page.getByTestId("card-menu-archive").click();
  expect(await vibes(page)).toContain(HARD_MS);
  await clearVibes(page);

  // 4. A bottom-nav tab (a[href]) — survives the client navigation via sessionStorage.
  await page.getByTestId("tab-settings").click();
  await expect(page).toHaveURL(/\/settings/);
  expect(await vibes(page)).toContain(HARD_MS);
  await clearVibes(page);

  // 5. NEGATIVE: a tap (click) on a plain, non-interactive element must NOT buzz.
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.id = "inert-probe";
    document.body.appendChild(d);
    d.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  });
  expect(await vibes(page)).toEqual([]);
});
