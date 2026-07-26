#!/usr/bin/env node
// Affected-UI-specs resolver (PROTOTYPE — heavy audio cluster only).
//
// PR CI may skip the expensive audio-domain Playwright specs when the diff
// provably cannot affect them; the FULL suite still always runs post-merge
// (release.yml → ci.yml with no base ref ⇒ ALL), so a wrong skip is bounded to
// the PR gate, never the deploy gate.
//
// HOW IT DECIDES (conservative by construction — every unknown ⇒ run ALL):
//  1. No BASE_SHA (post-merge / workflow_dispatch / local) ................ ALL
//  2. Any changed file matching a GLOBAL trigger (config, deps, fixtures,
//     API routes, data layer, migrations, workflows, root app shell) ...... ALL
//  3. Any changed src/ file that no longer exists (delete/rename — the
//     import graph can't see what it USED to feed) ........................ ALL
//  4. Otherwise: a skippable domain RUNS iff the changed set intersects the
//     TRANSITIVE IMPORT CLOSURE of its entry files (component tree + libs),
//     or one of its own spec/snapshot files changed. The closure is computed
//     fresh per run, so new imports join it automatically — no hand-kept map
//     of "which lib belongs to audio" to rot.
//
// OUTPUT (stdout, single line): "ALL", or the space-separated spec paths TO RUN
// (= every UI spec minus the skipped domains). Diagnostics go to stderr; a
// human-readable skip report is appended to $GITHUB_STEP_SUMMARY when set.
// Any thrown error ⇒ the caller falls back to ALL (fail SAFE, not fail open).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const UI_DIR = "tests/integration/ui";

// ── Skippable domains ──────────────────────────────────────────────────────────
// The audio/reading-view cluster: ~40% of suite serial time, and its code paths
// (engine, player, sentence sync) are the most stable in the app. Entries are the
// components/hooks the specs exercise through the browser — the closure from
// these reaches audio-engine, player-queue, sentence-split, smooth-follow, etc.
export const DOMAINS = [
  {
    name: "audio",
    specs: [
      "audio-playback.spec.ts",
      "sentence-seek.spec.ts",
      "continue-playback.spec.ts",
      "sentence-refine-breathe.spec.ts",
      "mastbar-clearance.spec.ts",
      "passage-sr.spec.ts",
    ],
    entries: [
      "src/components/SnippetView.tsx",
      "src/components/SnippetReader.tsx",
      "src/components/SnippetReaderClient.tsx",
      "src/components/ReaderOverlay.tsx",
      "src/components/MiniPlayer.tsx",
      "src/components/PlayerStateAnnouncer.tsx",
      "src/context/PlayerProvider.tsx",
      "src/context/ReaderProvider.tsx",
      "src/hooks/useSpokenScroll.ts",
      "src/hooks/useAlignment.ts",
    ],
  },
];

// ── Global triggers: anything here can affect EVERY spec ⇒ never skip ─────────
// (API routes + data layer are global because specs seed/read through them and
// the app server serves them; the shared fixture/config files shape every run.)
export const GLOBAL_TRIGGERS = [
  /^package(-lock)?\.json$/,
  /^next\.config\.ts$/,
  /^tsconfig\.json$/,
  /^playwright\.config\.ts$/,
  /^\.github\//,
  /^supabase\//,
  /^scripts\/(worker-ports|run-with-port|ci\/)/,
  /^tests\/integration\/ui\/_fixtures\.ts$/,
  /^tests\/integration\/ui\/fixtures\//,
  /^src\/app\/api\//,
  /^src\/app\/layout\.tsx$/,
  /^src\/app\/globals\.css$/,
  /^src\/middleware\.ts$/,
  /^src\/proxy\.ts$/,
  /^src\/auth/,
  /^src\/instrumentation/,
  /^src\/lib\/pg\.ts$/,
  /^src\/lib\/[a-z-]*db\.ts$/, // db.ts, snippets-db.ts, lists-db.ts, …
  /^src\/lib\/env/,
  /^src\/sw\//,
  /^public\//,
];

// ── Import tracing ─────────────────────────────────────────────────────────────
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

export function extractImports(source) {
  const out = [];
  for (const m of source.matchAll(IMPORT_RE)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// Resolve an import specifier to a repo-relative file path, or null for
// packages / unresolvable paths. Handles `@/` (→ src/), relative paths, and
// the usual extension/index conventions.
export function resolveImport(spec, fromFile, root = ROOT) {
  let base;
  if (spec.startsWith("@/")) base = path.join(root, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(root, path.dirname(fromFile), spec);
  else return null; // bare package specifier
  const candidates = [
    base,
    `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`,
    path.join(base, "index.ts"), path.join(base, "index.tsx"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return path.relative(root, c).split(path.sep).join("/");
    }
  }
  return null;
}

// Transitive import closure (repo files only) from a set of entry files.
export function importClosure(entries, root = ROOT) {
  const seen = new Set();
  const queue = entries.filter((e) => fs.existsSync(path.join(root, e)));
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let src;
    try {
      src = fs.readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const spec of extractImports(src)) {
      const resolved = resolveImport(spec, file, root);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return seen;
}

// ── Decision ───────────────────────────────────────────────────────────────────
export function decide(changedFiles, { root = ROOT, domains = DOMAINS } = {}) {
  // An empty change set means the diff base is wrong (or nothing to test) —
  // never "optimize" that case; run everything.
  if (!changedFiles.length) return { mode: "ALL", reason: "empty change set" };
  // Global trigger?
  for (const f of changedFiles) {
    if (GLOBAL_TRIGGERS.some((re) => re.test(f))) {
      return { mode: "ALL", reason: `global trigger: ${f}` };
    }
  }
  // Deleted/renamed src file the graph can't attribute?
  for (const f of changedFiles) {
    if (f.startsWith("src/") && !fs.existsSync(path.join(root, f))) {
      return { mode: "ALL", reason: `deleted/renamed src file: ${f}` };
    }
  }
  const skipped = [];
  for (const d of domains) {
    const closure = importClosure(d.entries, root);
    const specPaths = d.specs.map((s) => `${UI_DIR}/${s}`);
    const hit = changedFiles.find(
      (f) =>
        closure.has(f) ||
        specPaths.some((p) => f === p || f.startsWith(p.replace(/\.ts$/, ".ts-snapshots/")))
    );
    if (hit) continue; // domain affected → keep its specs in the run
    skipped.push(d);
  }
  if (!skipped.length) return { mode: "ALL", reason: "every domain affected (or none skippable)" };
  const skippedSpecs = new Set(skipped.flatMap((d) => d.specs));
  const allSpecs = fs
    .readdirSync(path.join(root, UI_DIR))
    .filter((f) => f.endsWith(".spec.ts"))
    .sort();
  const run = allSpecs.filter((f) => !skippedSpecs.has(f)).map((f) => `${UI_DIR}/${f}`);
  return { mode: "SUBSET", run, skipped: skipped.map((d) => d.name), skippedSpecs: [...skippedSpecs] };
}

// ── CLI ────────────────────────────────────────────────────────────────────────
function main() {
  const base = process.env.BASE_SHA?.trim();
  if (!base) {
    console.error("[affected] no BASE_SHA — running the FULL suite (post-merge / local)");
    console.log("ALL");
    return;
  }
  const changed = execFileSync("git", ["diff", "--name-only", base, "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  console.error(`[affected] ${changed.length} changed file(s) vs ${base.slice(0, 7)}`);
  const verdict = decide(changed);
  if (verdict.mode === "ALL") {
    console.error(`[affected] ALL — ${verdict.reason}`);
    console.log("ALL");
    return;
  }
  // No silent caps: make the skip loudly visible in the log AND the job summary.
  console.error(`[affected] SKIPPING domains: ${verdict.skipped.join(", ")}`);
  console.error(`[affected] skipped specs:\n  - ${verdict.skippedSpecs.join("\n  - ")}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ⚡ UI specs skipped (unaffected by this diff)\n\n` +
        `Domains: **${verdict.skipped.join(", ")}**\n\n` +
        verdict.skippedSpecs.map((s) => `- \`${s}\``).join("\n") +
        `\n\n_The full suite still runs post-merge (release.yml)._\n`
    );
  }
  console.log(verdict.run.join(" "));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
