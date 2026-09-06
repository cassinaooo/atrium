// Build the Atrium passages for the login-prompt claim flow: the pt-BR
// translation split into chapter passages (rubric-delimited), ready for the
// bulk-import playbook (.claude/skills/bulk-import-passages) into the agent
// account. The owner then groups them into a List, Share → Copy link, and the
// /i/<short> URL goes into the manifest's `claimUrl`.
//
//   node scripts/troye-pipeline/build-claim-passages.mjs --out ~/troye-work/claim-passages.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const out = arg("out", "/home/claude/troye-work/claim-passages.json");
// "pt" (translation, default) or "enm" (the diplomatic transcription itself —
// note Atrium's TTS will stumble on ſ/þͤ; the books page player uses the
// speakable text instead, but the PASSAGE preserves the real transcription).
const lang = arg("lang", "pt");

const manifest = JSON.parse(
  fs.readFileSync(path.join(REPO, "content/books/historyes-of-troye.json"), "utf8"),
);

// A chapter rubric = a ¶-opening paragraph whose translation reads as a title
// (the translators rendered incipits as titles: "Como Saturno foi coroado…").
const isRubric = (par) => par.o.trimStart().startsWith("¶") && /^Como\b/.test(par.t.trim());

const text = (par) => (lang === "pt" ? par.t : par.o).trim();
const rubricTitle = (par) =>
  lang === "pt"
    ? par.t.trim().replace(/\.$/, "")
    : par.o.trim().replace(/^¶\s*/, "").replace(/\s*[:.]$/, "");

const chapters = [];
let current = {
  title: lang === "pt" ? "Prólogos — Caxton e Raoul le Fèvre" : "Prologues — Caxton & Raoul le Fèvre",
  body: [],
};
for (const page of manifest.pages) {
  if (page.blank) continue;
  for (const par of page.paragraphs) {
    if (isRubric(par)) {
      if (current.body.length) chapters.push(current);
      current = { title: rubricTitle(par), body: [] };
      continue;
    }
    // Continuation fragments glue onto the previous paragraph so passages
    // read as prose, not page-broken fragments.
    if (par.cont && current.body.length) {
      current.body[current.body.length - 1] += " " + text(par);
    } else {
      current.body.push(text(par));
    }
  }
}
if (current.body.length) chapters.push(current);

const bookTitle = lang === "pt" ? "As Histórias de Troia" : "The Historyes of Troye";
const chapterWord = lang === "pt" ? "Cap." : "Ch.";
const passages = chapters.map((c, i) => ({
  title: `${bookTitle} · ${i === 0 ? c.title : `${chapterWord} ${i}: ${c.title}`}`,
  body_markdown: c.body.join("\n\n"),
}));

fs.writeFileSync(out, JSON.stringify(passages, null, 1));
console.log(
  `${passages.length} chapter passages → ${out}\n` +
    passages.map((p) => `  - ${p.title.slice(0, 88)} (${p.body_markdown.length} chars)`).join("\n"),
);
