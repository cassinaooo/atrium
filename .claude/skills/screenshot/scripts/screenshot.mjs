import { chromium } from 'playwright';

const url = process.env.BASE_URL ?? 'http://localhost:3000/app'; // app lives under /app
const outputPath = process.env.OUTPUT ?? '/tmp/screenshot.png';

// Galaxy Z Fold 6, unfolded inner display, portrait — CSS viewport ~884x1104.
// deviceScaleFactor: 0.5 captures at half resolution (442x552) to keep
// screenshot token cost low — override via SCALE env if a sharper image is needed.
const scale = process.env.SCALE ? Number(process.env.SCALE) : 0.5;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 884, height: 1104 },
  deviceScaleFactor: scale,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle' });
await page.screenshot({ path: outputPath, fullPage: true });
await browser.close();
console.log(`Screenshot saved to ${outputPath}`);
