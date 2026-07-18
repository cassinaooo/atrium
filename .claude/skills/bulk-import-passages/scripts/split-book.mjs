// Split a book markdown into passages along chapter/part boundaries, capped at
// MAX_PARAS blank-line paragraphs per passage (the app's paragraph = a blank-line
// block, per src/lib/plan-reading.ts). Emits a manifest (titles + paragraph
// counts, NO bodies) and, with --emit-dir, one .md-body file per passage.
//
// Usage:
//   node split-book.mjs <mdFile> <bookTitle> [--emit <dir>]
//
// Unit rule: if the doc has ### headings, each ### is a unit (chapters) and the
// nearest preceding ## is the "part" context. Otherwise each ## is a unit.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const mdFile = args[0];
const bookTitle = args[1];
const emitIdx = args.indexOf("--emit");
const emitDir = emitIdx >= 0 ? args[emitIdx + 1] : null;
const capIdx = args.indexOf("--cap");
const MAX_PARAS = capIdx >= 0 ? Number(args[capIdx + 1]) : 200;
const dropBoilerplate = args.includes("--drop-boilerplate");

// A unit is "pure boilerplate" (dropped when --drop-boilerplate) when its label
// is a copyright / also-by / print-number-line / stray front block. Substantive
// sections (Note to the Reader, Glossary, Calcas, Acknowledgments, chapters,
// parts) are always kept.
function isBoilerplate(label) {
  if (label === "(front matter)") return true;
  const l = label.replace(/\s+/g, " ").trim();
  return (
    /^also by\b/i.test(l) ||
    /^copyright\b/i.test(l) ||
    /^\d+( \d+)+$/.test(l) // "10 9 8 7 6 5 4 3 2 1"
  );
}
if (!mdFile || !bookTitle) {
  console.error("usage: node split-book.mjs <mdFile> <bookTitle> [--emit <dir>]");
  process.exit(1);
}

const text = readFileSync(mdFile, "utf8").replace(/\r\n/g, "\n").trim();

// Blank-line-separated blocks (== plan-reading.ts paragraph rule).
const blocks = text.split(/\n[ \t]*\n+/).map((b) => b.trim()).filter(Boolean);

const headingOf = (b) => {
  const m = /^(#{1,6})\s+(.*)$/.exec(b.split("\n")[0]);
  return m ? { level: m[1].length, title: m[2].trim(), full: b } : null;
};

const hasH3 = blocks.some((b) => headingOf(b)?.level === 3);
const unitLevel = hasH3 ? 3 : 2;

// Walk blocks into units. A unit = { partTitle, unitTitle, blocks:[...] }.
// Headings above unitLevel update `part` context; the book `#` title is dropped
// from bodies. Content before the first unit heading is a "front" unit if
// substantive.
const units = [];
let part = null;
let cur = null;
const pushCur = () => { if (cur && cur.blocks.length) units.push(cur); cur = null; };

for (const b of blocks) {
  const h = headingOf(b);
  if (h && h.level === 1) { continue; } // drop bare book title
  if (h && h.level < unitLevel) { // part context (e.g. ## above ### chapters)
    pushCur();
    part = h.title;
    continue;
  }
  if (h && h.level === unitLevel) { // new unit
    pushCur();
    cur = { partTitle: part, unitTitle: h.title, blocks: [b] };
    continue;
  }
  // ordinary block
  if (!cur) cur = { partTitle: part, unitTitle: null, blocks: [] };
  cur.blocks.push(b);
}
pushCur();

// Build passages, splitting any unit > MAX_PARAS into balanced pieces.
const passages = [];
for (const u of units) {
  const label = u.unitTitle
    ? (u.partTitle && unitLevel === 3 ? `${u.partTitle} · ${u.unitTitle}` : u.unitTitle)
    : (u.partTitle || "(front matter)");
  if (dropBoilerplate && isBoilerplate(label)) continue;
  const n = u.blocks.length;
  if (n <= MAX_PARAS) {
    passages.push({ title: `${bookTitle} — ${label}`, blocks: u.blocks, unitLabel: label, piece: null });
    continue;
  }
  const pieces = Math.ceil(n / MAX_PARAS);
  const per = Math.ceil(n / pieces);
  for (let p = 0; p < pieces; p++) {
    const slice = u.blocks.slice(p * per, (p + 1) * per);
    if (!slice.length) continue;
    passages.push({
      title: `${bookTitle} — ${label} (${p + 1}/${pieces})`,
      blocks: slice,
      unitLabel: label,
      piece: `${p + 1}/${pieces}`,
    });
  }
}

// Manifest (no bodies).
const manifest = passages.map((p, i) => ({
  idx: i + 1,
  title: p.title,
  paragraphs: p.blocks.length,
  chars: p.blocks.join("\n\n").length,
}));

console.log(JSON.stringify({
  book: bookTitle,
  unitLevel,
  totalBlocks: blocks.length,
  passages: passages.length,
  maxParasInAnyPassage: Math.max(...passages.map((p) => p.blocks.length)),
  manifest,
}, null, 2));

if (emitDir) {
  mkdirSync(emitDir, { recursive: true });
  const slug = bookTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  passages.forEach((p, i) => {
    const num = String(i + 1).padStart(3, "0");
    writeFileSync(join(emitDir, `${slug}-${num}.md`), p.blocks.join("\n\n") + "\n");
  });
  writeFileSync(join(emitDir, `${slug}-manifest.json`), JSON.stringify({ bookTitle, passages: manifest }, null, 2));
}
