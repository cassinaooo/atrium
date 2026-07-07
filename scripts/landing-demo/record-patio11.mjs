// Records the landing-page patio11 demo (showcase 3.1) as a webm video.
//
// Flow: generic timeline mock → article opens (clearly long) → select all →
// copy → cut to Atrium → compose → dock Paste (rich HTML → markdown) → Save →
// reading view → Listen → first sentences light up and the view follows.
//
// Assumes the PROD server is running on :3000 with DISABLE_AUTH=true and the
// local Supabase stack is up. Run: node scripts/landing-demo/record-patio11.mjs
//
// iPhone form factor per the owner's call (393×852) — NOT the Fold.

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { execSync } from "node:child_process";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
mkdirSync(OUT_DIR, { recursive: true });

/* ------------------- deterministic slate: wipe + seed ------------------- */
// Every take starts from the same lived-in home: no leftovers from prior
// takes, two pre-saved passages so the collection doesn't look empty.
execSync(
  `supabase db query "DELETE FROM snippets USING users WHERE snippets.user_id = users.id AND users.google_id = 'test-user'" --local`,
  { stdio: "ignore" },
);
for (const seed of [
  {
    title: "Maker's schedule, manager's schedule",
    body_markdown:
      "One reason programmers dislike meetings so much is that they're on a different type of schedule from other people. Meetings cost them more.",
  },
  {
    title: "In praise of idleness",
    body_markdown:
      "A great deal of harm is being done in the modern world by belief in the virtuousness of work.",
  },
]) {
  const res = await fetch(`${BASE_URL}/api/snippets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(seed),
  });
  if (!res.ok) throw new Error(`seed failed: ${res.status}`);
}

const VIEWPORT = { width: 393, height: 852 };

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  recordVideo: { dir: OUT_DIR, size: VIEWPORT },
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], {
  origin: BASE_URL,
});

// Touch ripple on every pointerdown, so taps are visible in the recording.
await context.addInitScript(() => {
  addEventListener(
    "pointerdown",
    (e) => {
      const dot = document.createElement("div");
      dot.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;` +
        "width:44px;height:44px;border-radius:50%;background:rgba(40,40,40,.28);" +
        "border:2px solid rgba(255,255,255,.5);z-index:99999;pointer-events:none;" +
        "transition:transform .45s ease,opacity .45s ease;";
      document.body.appendChild(dot);
      requestAnimationFrame(() => {
        dot.style.transform = "scale(1.7)";
        dot.style.opacity = "0";
      });
      setTimeout(() => dot.remove(), 500);
    },
    { capture: true },
  );
});

const page = await context.newPage();
const pause = (ms) => page.waitForTimeout(ms);

// Eased (human-thumb) scroll by `dy` px over `ms`.
async function glide(dy, ms = 1200) {
  await page.evaluate(
    ([dy, ms]) =>
      new Promise((done) => {
        const y0 = scrollY;
        const t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
        (function step(now) {
          const t = Math.min(1, (now - t0) / ms);
          scrollTo(0, y0 + dy * ease(t));
          if (t < 1) requestAnimationFrame(step);
          else done();
        })(t0);
      }),
    [dy, ms],
  );
}

// Visible tap (ripple comes from the init script).
async function tap(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.tap();
}

// Quick fade-to-warm transition before an app switch.
async function fadeOut() {
  await page.evaluate(
    () =>
      new Promise((done) => {
        const veil = document.createElement("div");
        veil.style.cssText =
          "position:fixed;inset:0;background:#141210;opacity:0;z-index:100000;" +
          "transition:opacity .28s ease;";
        document.body.appendChild(veil);
        requestAnimationFrame(() => (veil.style.opacity = "1"));
        setTimeout(done, 320);
      }),
  );
}

/* ---------------------------- 1 · the timeline ---------------------------- */

await page.goto(`${BASE_URL}/__test__/landing-demo/timeline.html`, {
  waitUntil: "networkidle",
});
await pause(1400);

await glide(430, 1100); // browsing…
await pause(900);
await glide(330, 900); // …lands the shared-link post near center
await pause(1300); // reads the post

await tap(page.locator("#article-link"));
await page.waitForURL("**/article.html");
await pause(1800); // title + opening on screen

/* --------------------- 2 · the article — clearly long --------------------- */

await glide(900, 1500);
await pause(700);
await glide(1100, 1500);
await pause(600);
await glide(-2000, 900); // back to top — decision made: not now, listen instead
await pause(800);

// Long-press a paragraph → selection menu.
const firstPara = page.locator("#article p").first();
const box = await firstPara.boundingBox();
await page.mouse.move(box.x + 120, box.y + 12);
await page.mouse.down();
await pause(650);
await page.mouse.up();
await page.locator("#selmenu.show").waitFor();
await pause(700);

await tap(page.locator("#btn-selall")); // the whole essay lights up blue
await pause(1000);
await tap(page.locator("#btn-copy"));
await page.locator("#toast.show").waitFor();
await pause(1200);

/* ------------------------------ 3 · to Atrium ----------------------------- */

await fadeOut();
await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
// Don't linger on loading skeletons — wait for the seeded cards to render.
await page.getByText("In praise of idleness").waitFor({ timeout: 10000 });
await pause(1400);

await tap(page.getByTestId("new-snippet-fab"));
await page.waitForURL("**/snippets/new");
await pause(1100);

// Tap into the body field (engages the editor and its dock), then Paste —
// the real clipboard.read() path (HTML → markdown).
await tap(page.getByTestId("snippet-body-input"));
await page.getByTestId("editor-dock").waitFor();
await pause(900);
await tap(page.getByTestId("dock-paste"));
await page.waitForFunction(
  () => document.querySelector('[data-testid="snippet-body-input"]')?.value?.length > 500,
  { timeout: 5000 },
)
await pause(1600); // formatting lands clean — let it register

await tap(page.getByTestId("snippet-save"));
await page.waitForURL("**/snippets/**", { timeout: 15000 });
await pause(2000); // reading view settles

/* ------------------------------- 4 · Listen ------------------------------- */

await tap(page.getByTestId("snippet-play"));
// First sentence lights up.
await page
  .locator('[data-active-sentence="true"]')
  .first()
  .waitFor({ timeout: 60000 });
await pause(9000); // narration plays; highlight walks; the view follows

/* --------------------------------- finish --------------------------------- */

const video = page.video();
await context.close();
const path = await video.path();
await browser.close();
console.log(`\nRecorded: ${path}`);
