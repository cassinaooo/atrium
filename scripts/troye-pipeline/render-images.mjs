// Render single-page PDFs to web-sized JPEGs for the reading view's
// "see the original scan" toggle.
//
//   node scripts/troye-pipeline/render-images.mjs --work ~/troye-work
//
// Reads  <work>/pages/page-NNN.pdf
// Writes <work>/images/page-NNN.jpg  (max width 1400px, JPEG q72, ~250KB)
//
// The scans are JPEG2000 + JBIG2 encoded, which Node-side canvas stacks crash
// on (double free in @napi-rs/canvas + pdf.js wasm) — so rendering happens in
// headless Chromium via Playwright, where pdf.js's JPX/JBIG2 decoders are
// solid. pdf.js assets and the page PDFs are served to the browser through a
// route handler on a fake origin (file:// blocks ESM + wasm).
import { chromium } from "playwright";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const workDir = arg("work");
const maxWidth = Number(arg("width", "1400"));
const quality = Number(arg("quality", "0.72"));
if (!workDir) {
  console.error("usage: render-images.mjs --work <workdir> [--width 1400] [--quality 0.72]");
  process.exit(1);
}

const pagesDir = path.join(workDir, "pages");
const imagesDir = path.join(workDir, "images");
fs.mkdirSync(imagesDir, { recursive: true });

const PDFJS = path.dirname(require.resolve("pdfjs-dist/package.json"));
const pdfs = fs.readdirSync(pagesDir).filter((f) => f.endsWith(".pdf")).sort();

const browser = await chromium.launch();
const page = await browser.newPage();
await page.route("http://pdfhost.local/**", async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === "/") {
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" });
  }
  const fp = url.pathname.startsWith("/pdfjs/")
    ? path.join(PDFJS, url.pathname.slice("/pdfjs/".length))
    : path.join(pagesDir, path.basename(url.pathname));
  const types = { ".mjs": "text/javascript", ".wasm": "application/wasm", ".pdf": "application/pdf" };
  try {
    return route.fulfill({ contentType: types[path.extname(fp)] ?? "application/octet-stream", body: fs.readFileSync(fp) });
  } catch {
    return route.fulfill({ status: 404, body: "not found" });
  }
});
await page.goto("http://pdfhost.local/");

let rendered = 0;
for (const pdf of pdfs) {
  const jpg = path.join(imagesDir, pdf.replace(/\.pdf$/, ".jpg"));
  if (fs.existsSync(jpg)) continue;
  const dataUrl = await page.evaluate(
    async ({ file, maxWidth, quality }) => {
      const pdfjs = await import("/pdfjs/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/build/pdf.worker.mjs";
      const doc = await pdfjs.getDocument({
        url: `/${file}`,
        wasmUrl: "/pdfjs/wasm/",
        cMapUrl: "/pdfjs/cmaps/",
        standardFontDataUrl: "/pdfjs/standard_fonts/",
      }).promise;
      const pg = await doc.getPage(1);
      const vp1 = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: Math.min(maxWidth / vp1.width, 2) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await pg.render({ canvasContext: canvas.getContext("2d"), viewport: vp, canvas }).promise;
      const out = canvas.toDataURL("image/jpeg", quality);
      await doc.destroy();
      return out;
    },
    { file: pdf, maxWidth, quality },
  );
  fs.writeFileSync(jpg, Buffer.from(dataUrl.split(",")[1], "base64"));
  rendered++;
  console.log(`${path.basename(jpg)} (${fs.statSync(jpg).size} bytes)`);
}

await browser.close();
console.log(`done — ${rendered} rendered, ${pdfs.length - rendered} already present`);
