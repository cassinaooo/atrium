// Regenerates the rasterised Atrium brand assets (PWA icons, favicon.ico, Apple
// touch icon, OG/Twitter card) from the canonical Atrium mark. The committed
// PNG/ICO outputs are what ship — run this only when the mark or palette changes:
//
//   node scripts/identity/gen-assets.mjs
//
// The hand-authored SVG sources (public/atrium-mark.svg, src/app/icon.svg, …) are
// edited directly; this script keeps the rasters in sync with them. Needs the
// Playwright chromium browser (npx playwright install chromium).
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const PAPER = "#fdfaf7", INK = "#262219", BRONZE = "#a75e0c";

// The Atrium mark — a squared letter A (graphite) crossed by a bent bronze
// crossbar — authored to fill a 100×100 box. Wrapped in translate(0 -4.79) so
// the mark's visual mass centre (not its bounding box) lands at the 100×100
// centre — the mark is bottom-heavy (low crossbar + wide leg-base), so geometric
// centering reads as sitting low, especially inside masked app icons.
const MARK = `<g transform="translate(0 -4.79)">
  <path fill="${INK}" d="M 19.5 88 L 28.01 22.46 Q 28.65 17.5 33.65 17.5 L 66.35 17.5 Q 71.35 17.5 71.99 22.46 L 80.5 88 L 69.5 88 L 62.17 31.48 Q 61.78 28.5 58.78 28.5 L 41.22 28.5 Q 38.22 28.5 37.83 31.48 L 30.5 88 Z"/>
  <path fill="${BRONZE}" d="M 12.17 60.17 Q 12.43 58.19 14.4 58.52 L 48.03 64.17 Q 50 64.5 51.97 64.17 L 85.6 58.52 Q 87.57 58.19 87.83 60.17 L 88.74 67.21 Q 89 69.19 87.03 69.51 L 51.97 75.18 Q 50 75.5 48.03 75.18 L 12.97 69.51 Q 11 69.19 11.26 67.21 Z"/>
</g>`;

// All tiles inset the mark to markScale for breathing room (0.72 — a comfortable
// amount that clears every launcher mask without clipping the A's legs). The mark
// is already optically centred inside its 100×100 box (see MARK above), so every
// tile inherits the centering regardless of scale.
function tileSvg({ rx = 22, markScale = 0.72 } = {}) {
  const t =
    markScale === 1
      ? ""
      : `transform="translate(${50 * (1 - markScale)} ${50 * (1 - markScale)}) scale(${markScale})"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
    <rect width="100" height="100" rx="${rx}" fill="${PAPER}"/>
    <g ${t}>${MARK}</g>
  </svg>`;
}

mkdirSync(join(REPO, "public/icons"), { recursive: true });
const browser = await chromium.launch();

async function raster(svg, size) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<!doctype html><html><body style="margin:0"><div style="width:${size}px;height:${size}px">${svg.replace(
      'width="100" height="100"',
      `width="${size}" height="${size}"`,
    )}</div></body></html>`,
  );
  const buf = await page.screenshot({
    clip: { x: 0, y: 0, width: size, height: size },
  });
  await page.close();
  return buf;
}

// PWA "any" icons — rounded tile.
const anyTile = tileSvg({ rx: 22 });
for (const s of [192, 512])
  writeFileSync(join(REPO, `public/icons/icon-${s}.png`), await raster(anyTile, s));

// Maskable — full-bleed paper, mark at 0.72 (well inside the 80% safe zone).
const maskTile = tileSvg({ rx: 0, markScale: 0.72 });
for (const s of [192, 512])
  writeFileSync(join(REPO, `public/icons/maskable-${s}.png`), await raster(maskTile, s));

// Apple touch icon — full-bleed paper (iOS applies its own corner mask).
writeFileSync(join(REPO, "src/app/apple-icon.png"), await raster(tileSvg({ rx: 0 }), 180));

// favicon.ico — pack 16/32/48 PNGs of the rounded tile.
const icoSizes = [16, 32, 48];
const pngs = [];
for (const s of icoSizes) pngs.push(await raster(tileSvg({ rx: 22 }), s));
writeFileSync(join(REPO, "src/app/favicon.ico"), packIco(icoSizes, pngs));

// OG / social card (1200×630) — also reused as the Twitter card.
{
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  await page.goto(`file://${join(HERE, "og-template.html")}`);
  await page.waitForTimeout(1400); // webfonts
  const buf = await page.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } });
  writeFileSync(join(REPO, "src/app/opengraph-image.png"), buf);
  writeFileSync(join(REPO, "src/app/twitter-image.png"), buf);
  await page.close();
}

await browser.close();
console.log("Atrium brand assets regenerated.");

// Minimal ICO container holding PNG payloads (supported by all modern browsers).
function packIco(sizes, buffers) {
  const n = sizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(n, 4);
  const dir = Buffer.alloc(16 * n);
  let offset = 6 + 16 * n;
  for (let i = 0; i < n; i++) {
    const s = sizes[i], png = buffers[i], e = 16 * i;
    dir.writeUInt8(s >= 256 ? 0 : s, e + 0);
    dir.writeUInt8(s >= 256 ? 0 : s, e + 1);
    dir.writeUInt8(0, e + 2);
    dir.writeUInt8(0, e + 3);
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(png.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += png.length;
  }
  return Buffer.concat([header, dir, ...buffers]);
}
