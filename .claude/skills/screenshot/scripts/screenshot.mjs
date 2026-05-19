import { chromium } from 'playwright';

const url = process.env.BASE_URL ?? 'http://localhost:3000';
const outputPath = process.env.OUTPUT ?? '/tmp/home-screenshot.png';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(url, { waitUntil: 'networkidle' });
await page.screenshot({ path: outputPath, fullPage: true });
await browser.close();
console.log(`Screenshot saved to ${outputPath}`);
