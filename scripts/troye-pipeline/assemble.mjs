// Merge the correction + translation outputs into the committed manifest the
// reader route renders from.
//
//   node scripts/troye-pipeline/assemble.mjs --work ~/troye-work
//
// Reads  <work>/corrected/page-NNN.json   ({ n, blank, note, paragraphs: [{text, cont}] })
//        <work>/translated/page-NNN.json  ({ n, paragraphs: [string] })
// Writes content/books/historyes-of-troye.json
//
// Hard-fails on any mismatch (missing page, paragraph-count drift) — a broken
// pipeline run must not assemble. The committed manifest is then validated
// again by tests/unit/books.test.ts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const workDir = arg("work");
const pages = Number(arg("pages", "50"));
if (!workDir) {
  console.error("usage: assemble.mjs --work <workdir> [--pages 50]");
  process.exit(1);
}

const out = {
  slug: "historyes-of-troye",
  title: "The Recuyell of the Historyes of Troye",
  author: "Raoul le Fèvre · translated by William Caxton (c. 1473–74)",
  imageBase:
    process.env.BOOK_IMAGES_BASE_URL || "https://storage.googleapis.com/<your-bucket>/historyes-of-troye/pages",
  pages: [],
};

const problems = [];
for (let n = 1; n <= pages; n++) {
  const id = String(n).padStart(3, "0");
  const cPath = path.join(workDir, "corrected", `page-${id}.json`);
  const tPath = path.join(workDir, "translated", `page-${id}.json`);
  if (!fs.existsSync(cPath)) {
    problems.push(`missing corrected page ${n}`);
    continue;
  }
  if (!fs.existsSync(tPath)) {
    problems.push(`missing translated page ${n}`);
    continue;
  }
  const corrected = JSON.parse(fs.readFileSync(cPath, "utf8"));
  const translated = JSON.parse(fs.readFileSync(tPath, "utf8"));
  if (corrected.n !== n || translated.n !== n) {
    problems.push(`page ${n}: n mismatch (corrected ${corrected.n}, translated ${translated.n})`);
    continue;
  }
  if (corrected.paragraphs.length !== translated.paragraphs.length) {
    problems.push(
      `page ${n}: paragraph count drift (corrected ${corrected.paragraphs.length}, translated ${translated.paragraphs.length})`,
    );
    continue;
  }
  const page = {
    n,
    image: `page-${id}.jpg`,
    paragraphs: corrected.paragraphs.map((p, i) => {
      const para = { o: p.text, t: translated.paragraphs[i] };
      if (p.cont) para.cont = true;
      return para;
    }),
  };
  if (corrected.blank) {
    page.blank = true;
    if (corrected.note) page.note = corrected.note;
  }
  out.pages.push(page);
}

if (problems.length) {
  console.error("assemble failed:\n" + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}

const target = path.join(REPO, "content/books/historyes-of-troye.json");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(out, null, 1) + "\n");
console.log(
  `wrote ${target}: ${out.pages.length} pages, ` +
    `${out.pages.reduce((a, p) => a + p.paragraphs.length, 0)} aligned paragraphs, ` +
    `${out.pages.filter((p) => p.blank).length} blank`,
);
