// Import split-book passages into one user's account, faithful to the app save
// path: savePassage(googleId,{text,title}) -> createSnippet. Each row =
// (user_id, title, body_markdown, position=min-1, archival_status='active',
// origin='user'); id/collection_position/created_at/updated_at default. One
// INSERT per statement via `supabase db query --<target> -f`, executed in
// REVERSE reading order so the newest-on-top collection reads top-to-bottom.
//
// Book text is read from disk into a dollar-quoted SQL file; it never enters
// argv/stdout. Only titles/counts are printed.
//
// Usage: node import-passages.mjs <uid> <local|linked> <dir:manifest.json> [<dir:manifest.json> ...]

import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const [uid, target, ...dirs] = process.argv.slice(2);
if (!uid || !["local", "linked"].includes(target) || !dirs.length) {
  console.error("usage: node import-passages.mjs <uid> <local|linked> <dir:manifest.json> ...");
  process.exit(1);
}
if (!/^[0-9a-f-]{36}$/.test(uid)) { console.error("uid not a plain uuid"); process.exit(1); }

// Build reading-order list across all books.
const order = [];
for (const spec of dirs) {
  const [dir, manifestFile] = spec.split(":");
  const manifest = JSON.parse(readFileSync(join(dir, manifestFile), "utf8"));
  const slug = manifest.bookTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  manifest.passages.forEach((p, i) => {
    const num = String(i + 1).padStart(3, "0");
    order.push({ title: p.title, bodyPath: join(dir, `${slug}-${num}.md`), paragraphs: p.paragraphs });
  });
}

function tag(text) {
  for (let i = 0; i < 100; i++) {
    const t = `$imp_${randomBytes(6).toString("hex")}$`;
    if (!text.includes(t)) return t;
  }
  throw new Error("no safe dollar tag");
}

function insertOne(title, body) {
  const bt = tag(body), tt = tag(title);
  const sql = `insert into snippets
  (user_id, title, body_markdown, position, archival_status, origin)
values (
  '${uid}', ${tt}${title}${tt}, ${bt}${body}${bt},
  (select coalesce(min(position),1)-1 from snippets where user_id='${uid}'),
  'active', 'user'
) returning id, position, length(body_markdown) as len;`;
  const tmp = `/tmp/imp_${randomBytes(6).toString("hex")}.sql`;
  writeFileSync(tmp, sql);
  const out = execFileSync("supabase", ["db", "query", `--${target}`, "-f", tmp], {
    cwd: "/home/claude/projects/content-import", encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  const m = /"id":\s*"([0-9a-f-]+)"[\s\S]*?"len":\s*(\d+)[\s\S]*?"position":\s*(-?\d+)/.exec(out)
        || /"len":\s*(\d+)[\s\S]*?"position":\s*(-?\d+)[\s\S]*?"id":\s*"([0-9a-f-]+)"/.exec(out);
  return out;
}

// Insert in REVERSE so reading order == top of the newest-on-top collection.
const results = [];
let n = 0;
for (let k = order.length - 1; k >= 0; k--) {
  const p = order[k];
  const body = readFileSync(p.bodyPath, "utf8").trim();
  const out = insertOne(p.title, body);
  const id = (/"id":\s*"([0-9a-f-]+)"/.exec(out) || [])[1];
  const pos = (/"position":\s*(-?\d+)/.exec(out) || [])[1];
  const len = (/"len":\s*(\d+)/.exec(out) || [])[1];
  results.push({ title: p.title, id, pos, len, paras: p.paragraphs });
  n++;
  console.log(`[${String(n).padStart(3)}/${order.length}] pos=${String(pos).padStart(5)} len=${String(len).padStart(6)} ${p.title}`);
  if (!id) { console.error("!! insert returned no id -- aborting"); process.exit(1); }
}
writeFileSync(`/tmp/import_results_${target}.json`, JSON.stringify(results, null, 2));
console.log(`\nDONE: ${results.length} passages inserted for ${uid} (${target}).`);
