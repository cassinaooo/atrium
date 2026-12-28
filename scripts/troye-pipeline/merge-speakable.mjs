// Merge the speakable-pass output into the committed manifest as per-paragraph
// `os` (original, speakable) fields.
//
//   node scripts/troye-pipeline/merge-speakable.mjs --work ~/troye-work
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
if (!workDir) {
  console.error("usage: merge-speakable.mjs --work <workdir>");
  process.exit(1);
}

const target = path.join(REPO, "content/books/historyes-of-troye.json");
const manifest = JSON.parse(fs.readFileSync(target, "utf8"));
const problems = [];

for (const page of manifest.pages) {
  const id = String(page.n).padStart(3, "0");
  const f = path.join(workDir, "speakable", `page-${id}.json`);
  if (!fs.existsSync(f)) {
    if (!page.blank) problems.push(`missing speakable page ${page.n}`);
    continue;
  }
  const sp = JSON.parse(fs.readFileSync(f, "utf8"));
  if (sp.paragraphs.length !== page.paragraphs.length) {
    problems.push(`page ${page.n}: speakable count drift (${sp.paragraphs.length} vs ${page.paragraphs.length})`);
    continue;
  }
  page.paragraphs.forEach((par, i) => {
    par.os = sp.paragraphs[i];
  });
}

if (problems.length) {
  console.error("merge-speakable failed:\n" + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
// Speakable text present for every printed paragraph → the pre-rendered audio
// is addressable; publish the base the player builds clip/marker URLs from.
manifest.audioBase =
  process.env.BOOK_AUDIO_BASE_URL || "https://storage.googleapis.com/<your-bucket>/historyes-of-troye/audio";
fs.writeFileSync(target, JSON.stringify(manifest, null, 1) + "\n");
console.log(`merged speakable text into ${manifest.pages.reduce((a, p) => a + p.paragraphs.length, 0)} paragraphs`);
