// Run the scroll measurement N times and aggregate (median + spread), so a single
// noisy frame capture doesn't drive the conclusion.
//
//   node scripts/scroll-perf/run-trials.mjs --mode auto --port 34326 --trials 5 --label current
//
// Prints a compact table + a JSON blob of every trial's metrics.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { median } from "./lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => { if (x.startsWith("--")) a.push([x.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? true : arr[i + 1]]); return a; }, []));
const MODE = args.mode || "auto";
const PORT = args.port || "34326";
const TRIALS = Number(args.trials || 5);
const LABEL = args.label || MODE;
const CPU = args.cpu || "1";

const rows = [];
for (let i = 0; i < TRIALS; i++) {
  const out = `/tmp/sp-trial-${LABEL}-${MODE}-${i}`;
  const r = spawnSync("node", [path.join(HERE, "measure-scroll.mjs"), "--mode", MODE, "--out", out, "--port", String(PORT), "--cpu", String(CPU)], { encoding: "utf8", env: { ...process.env, PORT: String(PORT) }, timeout: 200000 });
  if (r.status !== 0) { console.error(`trial ${i} FAILED:\n${r.stderr?.slice(-500)}`); continue; }
  try {
    const res = JSON.parse(fs.readFileSync(path.join(out, "result.json"), "utf8"));
    rows.push(res.metrics);
    const m = res.metrics;
    console.error(`  trial ${i}: latency=${m.firstMoveLatencyMs}ms dur=${m.transitionDurationMs}ms travel=${m.totalTravelPx}px maxGap=${m.maxFrameGapMs}ms frames=${m.frames}`);
  } catch (e) { console.error(`trial ${i} parse error: ${e.message}`); }
}

const pick = (k) => rows.map((r) => r[k]).filter((x) => x != null);
const summ = (k) => { const xs = pick(k); return xs.length ? { median: round(median(xs)), min: Math.min(...xs), max: Math.max(...xs), n: xs.length } : null; };
function round(x) { return Math.round(x * 10) / 10; }

const summary = {
  label: LABEL, mode: MODE, trials: rows.length,
  firstMoveLatencyMs: summ("firstMoveLatencyMs"),
  transitionDurationMs: summ("transitionDurationMs"),
  totalTravelPx: summ("totalTravelPx"),
  maxFrameGapMs: summ("maxFrameGapMs"),
  frameDtMedianMs: (() => { const xs = rows.map((r) => r.frameDtMs?.median).filter((x) => x != null); return xs.length ? round(median(xs)) : null; })(),
};
console.log("\n" + JSON.stringify(summary, null, 2));
