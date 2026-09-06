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

const manifest = JSON.parse(
  fs.readFileSync(path.join(REPO, "content/books/historyes-of-troye.json"), "utf8"),
);

// A chapter rubric = a ¶-opening paragraph whose translation reads as a title
// (the translators rendered incipits as titles: "Como Saturno foi coroado…").
const isRubric = (par) => par.o.trimStart().startsWith("¶") && /^Como\b/.test(par.t.trim());

const chapters = [];
let current = { title: "Prólogos — Caxton e Raoul le Fèvre", body: [] };
for (const page of manifest.pages) {
  if (page.blank) continue;
  for (const par of page.paragraphs) {
    if (isRubric(par)) {
      if (current.body.length) chapters.push(current);
      current = { title: par.t.trim().replace(/\.$/, ""), body: [] };
      continue;
    }
    // Continuation fragments glue onto the previous paragraph so passages
    // read as prose, not page-broken fragments.
    if (par.cont && current.body.length) {
      current.body[current.body.length - 1] += " " + par.t.trim();
    } else {
      current.body.push(par.t.trim());
    }
  }
}
if (current.body.length) chapters.push(current);

const passages = chapters.map((c, i) => ({
  title: `As Histórias de Troia · ${i === 0 ? c.title : `Cap. ${i}: ${c.title}`}`,
  body_markdown: c.body.join("\n\n"),
}));

fs.writeFileSync(out, JSON.stringify(passages, null, 1));
console.log(
  `${passages.length} chapter passages → ${out}\n` +
    passages.map((p) => `  - ${p.title.slice(0, 88)} (${p.body_markdown.length} chars)`).join("\n"),
);
