// Template for ad-hoc Playwright UI flows that capture screenshots at
// labelled steps. Copy into /tmp/<task>.mjs, fill in the FLOW section,
// then run with `node /tmp/<task>.mjs`.
//
// Assumes the dev server is already running on localhost:3000 with
// DISABLE_AUTH=true so the session check is bypassed.

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT_DIR  = process.env.OUT_DIR  ?? '/tmp/adhoc-ui';
mkdirSync(OUT_DIR, { recursive: true });

// Galaxy Z Fold 6 unfolded portrait (the app's primary form factor).
// Lower deviceScaleFactor → smaller PNGs → fewer tokens if you pipe through gemini.
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 884, height: 1104 },
  deviceScaleFactor: 0.5,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();

const shots = [];
async function snap(label) {
  const path = `${OUT_DIR}/${String(shots.length + 1).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path });
  shots.push(path);
  console.log(`captured ${path}`);
}

// ----------------------- FLOW ------------------------
// Replace this block with the steps for the scenario you're capturing.
// Common gotchas baked into this template:
//   - Type into the URL field with page.keyboard.type so React's onChange
//     fires (page.fill bypasses React and the form can submit natively
//     before hydration completes).
//   - Use getByRole({name}) instead of generic selectors — multiple buttons
//     may share type=submit (e.g. the Sign out button).

await page.goto(BASE_URL, { waitUntil: 'networkidle' });
await snap('home');

// EXAMPLE: open the link-preview modal and screenshot each tab.
// await page.click('input[type="url"]');
// await page.keyboard.type(`${BASE_URL}/__test__/article.html`);
// await page.getByRole('button', { name: 'Preview' }).click();
// await page.getByRole('button', { name: 'Close preview' }).waitFor();
// for (const tab of ['Readability', 'Full page', 'No JS']) {
//   await page.getByRole('button', { name: tab }).click();
//   await page.waitForTimeout(tab === 'Readability' ? 3000 : 1500);
//   await snap(tab.toLowerCase().replace(/\s+/g, '-'));
// }
// ----------------------- END FLOW --------------------

await browser.close();
console.log(`\nDone. ${shots.length} screenshots in ${OUT_DIR}`);
