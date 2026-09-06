// Split the source scan into single-page PDFs (the unit every later stage
// consumes: rendering, OCR, and the Claude correction pass all take one page).
//
//   node scripts/troye-pipeline/extract-pages.mjs \
//     --pdf ~/troye-work/troye.pdf --pages 50 --out ~/troye-work
//
// Writes <out>/pages/page-NNN.pdf. Idempotent — existing files are skipped.
import { PDFDocument } from "pdf-lib";
import fs from "node:fs";
import path from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const pdfPath = arg("pdf");
const pageCount = Number(arg("pages", "50"));
const outDir = arg("out");
if (!pdfPath || !outDir) {
  console.error("usage: extract-pages.mjs --pdf <scan.pdf> --pages <n> --out <workdir>");
  process.exit(1);
}

const pagesDir = path.join(outDir, "pages");
fs.mkdirSync(pagesDir, { recursive: true });

const doc = await PDFDocument.load(fs.readFileSync(pdfPath), { ignoreEncryption: true });
const total = doc.getPageCount();
const n = Math.min(pageCount, total);
console.log(`source has ${total} pages; extracting first ${n}`);

for (let p = 0; p < n; p++) {
  const file = path.join(pagesDir, `page-${String(p + 1).padStart(3, "0")}.pdf`);
  if (fs.existsSync(file)) continue;
  const out = await PDFDocument.create();
  const [pg] = await out.copyPages(doc, [p]);
  out.addPage(pg);
  fs.writeFileSync(file, await out.save());
  console.log(path.basename(file));
}
console.log("done");
