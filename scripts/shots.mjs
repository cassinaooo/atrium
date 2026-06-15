// Captures every required prototype state at the Fold-6-closed viewport.
// Uses dispatchEvent("click") for overlay/menu items — bubbles to React's root
// listener, immune to hit-test/stacking jitter under next-dev.
// Usage: node scripts/shots.mjs <outDir> [baseURL]
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import path from "path";

const OUT = process.argv[2] || "docs/shots/lectern";
const BASE = process.argv[3] || "http://localhost:3000";
const VW = 344, VH = 845; // Galaxy Z Fold 6 cover screen, CSS px

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: VW, height: VH },
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
});
const page = await ctx.newPage();
page.setDefaultTimeout(15000);

async function go(url) {
  await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 30000 });
  await page
    .locator("html[data-hydrated='1']")
    .waitFor({ state: "attached", timeout: 12000 })
    .catch(() => {}); // non-fatal: fall through to a fixed settle below
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(700);
}
async function shot(name) {
  await page.screenshot({ path: path.join(OUT, name + ".png") });
  console.log("✓", name);
}
// fire a React click that bubbles to the root listener (bypasses hit-testing)
async function tap(locator) {
  const el = locator.first();
  await el.waitFor({ state: "attached", timeout: 8000 });
  await el.dispatchEvent("click");
}
// tap something, then wait for `sel` to show; retry whole thing on jitter
async function tapUntil(makeLocator, sel, reset) {
  for (let i = 0; i < 5; i++) {
    try {
      await tap(makeLocator());
      await page.locator(sel).first().waitFor({ state: "visible", timeout: 2500 });
      await page.waitForTimeout(220);
      return;
    } catch {
      if (reset) await reset().catch(() => {});
      await page.waitForTimeout(400);
    }
  }
  throw new Error("never appeared: " + sel);
}
const role = (name) => page.getByRole("button", { name });
const openMenu = () => tapUntil(() => role("More actions"), ".menu");

// 1. Library
await go("/");
await shot("01-library");

// 2. Loading
await go("/?demo=loading");
await shot("02-library-loading");

// 3. Card menu
await go("/");
await openMenu();
await shot("03-card-menu");

// 4. Share sheet
await tapUntil(() => page.locator(".menu").getByRole("button", { name: "Share" }), ".sheet");
await shot("04-share-sheet");
// 5. Share sent (30d TTL)
await tap(role("Marcus"));
await page.waitForTimeout(1100);
await shot("05-share-sent");

// 6. Delete confirm
await go("/");
await openMenu();
await tapUntil(() => page.locator(".menu").getByRole("button", { name: "Delete" }), ".dialog");
await shot("06-delete-confirm");

// 7. Reading (idle)
await go("/read/t1");
await shot("07-reading");

// 8. Reading — playing + highlight + mini player
await go("/read/t1?play=1");
await page.waitForTimeout(4200);
await shot("08-reading-playing");

// 9. Highlight over blockquote/list
await go("/read/t1?play=1&seg=6");
await page.waitForTimeout(1200);
await shot("09-reading-highlight-quote");

// 9b. Highlight over a link
await go("/read/t1?play=1&seg=11");
await page.waitForTimeout(1200);
await shot("09b-reading-highlight-link");

// 10. Paused
await go("/read/t1?play=1&seg=2");
await page.waitForTimeout(1000);
await tap(page.locator(".read-actions").getByRole("button", { name: "Pause" }));
await page.waitForTimeout(400);
await shot("10-reading-paused");

// 11. Refine panel
await go("/read/t2");
await tapUntil(() => role("Refine"), ".refine");
await shot("11-refine-panel");
// 12. Refine streaming
await tapUntil(() => page.locator(".refine").getByRole("button", { name: "Refine" }), ".refine-stream");
await page.waitForTimeout(2000);
await shot("12-refine-streaming");

// 13/14. Edit
await go("/read/t2/edit");
await shot("13-edit-write");
await tap(role("Preview"));
await page.waitForTimeout(300);
await shot("14-edit-preview");

// 15. Settings
await go("/settings");
await shot("15-settings");

// 16. Archive
await go("/archive");
await shot("16-archive");

// 17. Shared
await go("/shared");
await shot("17-shared");

// 18. Landing
await go("/landing");
await shot("18-landing");

// 19. Login
await go("/login");
await shot("19-login");

// 20. Link reading view
await go("/read/l1");
await shot("20-reading-link");

await browser.close();
console.log("done →", OUT);
