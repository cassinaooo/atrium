// Shared helpers for the sentence-transition scroll harness.
//
// See scripts/scroll-perf/README.md for the full "why". In short: we drive a real
// reading-view scroll transition, capture EVERY painted frame via CDP screencast,
// and locate a pure-green marker glyph in each frame ALGORITHMICALLY (sharp → raw
// RGBA → topmost green row). No screenshot is ever read into a model / Gemini — the
// glyph position is decided by pixel math. That green-Y(t) curve is the ground truth
// for: trigger→first-movement latency, transition duration, and frame stutter.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HARNESS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HARNESS_DIR, "..", "..");

// The test passage title — stable so re-runs replace, never accumulate.
export const PASSAGE_TITLE = "Scroll Perf Harness Passage";

// Read a KEY=VALUE from .env.local (gitignored; written by /start-supabase).
export function envFromLocal(key) {
  const p = path.join(REPO_ROOT, ".env.local");
  const txt = fs.readFileSync(p, "utf8");
  for (const line of txt.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, "");
  }
  throw new Error(`${key} not found in .env.local`);
}

// A tall single-paragraph passage: many short, distinct sentences so the highlight
// advances sentence-by-sentence within ONE clip, and the paragraph is far taller
// than the viewport so anchoring a mid-paragraph sentence to the top forces a real,
// measurable scroll. Sentences are numbered so a failure is legible.
export function harnessMarkdown(nSentences = 50) {
  const words = [
    "The", "quiet", "current", "of", "the", "river", "carried", "the", "small",
    "wooden", "boat", "past", "the", "old", "stone", "bridge", "toward", "the",
    "distant", "hills", "under", "a", "pale", "morning", "sky", "while", "birds",
    "traced", "slow", "arcs", "above", "the", "reeds", "and", "the", "water",
    "whispered", "over", "smooth", "grey", "pebbles",
  ];
  const out = [];
  for (let i = 0; i < nSentences; i++) {
    // ~2 lines each at 884px so a per-sentence follow scroll is a clear ~80–120px.
    const len = 26 + (i % 5) * 3;
    const body = Array.from({ length: len }, (_, j) => words[(i + j) % words.length]).join(" ");
    out.push(`Sentence ${i + 1}: ${body}.`);
  }
  // ONE paragraph (no blank lines) → one segment → one clip → per-sentence highlight.
  return out.join(" ");
}

// Detect the topmost row that contains a run of "pure green" pixels (our injected
// marker background). Pure algorithmic detection — no vision model. Returns the row
// index (device px, top origin) of the marker's top edge, or null if not present.
//
// `raw` is packed pixels from sharp.raw(); `ch` is the channel count (screencast PNGs
// decode to 3-channel RGB). A pixel is "marker green" when G is high and R,B are low
// (the injected marker is #00e000 on warm-paper content that never is).
export function findMarkerTopY(raw, width, height, ch = 3) {
  const GREEN_MIN = 170; // G channel
  const RB_MAX = 90; // R and B channels
  const MIN_RUN = Math.max(8, Math.floor(width * 0.02)); // ignore stray green specks
  for (let y = 0; y < height; y++) {
    let count = 0;
    const rowStart = y * width * ch;
    for (let x = 0; x < width; x++) {
      const o = rowStart + x * ch;
      if (raw[o + 1] >= GREEN_MIN && raw[o] <= RB_MAX && raw[o + 2] <= RB_MAX) {
        count++;
        if (count >= MIN_RUN) return y;
      } else {
        count = 0;
      }
    }
  }
  return null;
}

// True when the red trigger-flash (#ff0000) is present in the top-left corner region.
export function hasFlash(raw, width, height, ch = 3) {
  const H = Math.min(48, height), W = Math.min(80, width);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * width + x) * ch;
      if (raw[o] > 200 && raw[o + 1] < 70 && raw[o + 2] < 70) return true;
    }
  }
  return false;
}

// From a series of {t, y} samples (y = marker top, px; t = ms), compute the
// transition metrics relative to a trigger time `t0` (ms). Movement is measured
// against the pre-trigger resting y (median of samples at/just before t0).
export function analyzeMotion(samples, t0, opts = {}) {
  const MOVE_EPS = opts.moveEps ?? 2; // px — below this is noise/settled
  const SETTLE_EPS = opts.settleEps ?? 1.5; // px within final for "settled"
  const pre = samples.filter((s) => s.t <= t0 && s.y != null);
  const post = samples.filter((s) => s.t >= t0 && s.y != null);
  if (post.length < 2) return { error: "not enough post-trigger samples", nPost: post.length };
  const y0 = pre.length ? median(pre.slice(-5).map((s) => s.y)) : post[0].y;
  const yFinal = median(post.slice(-5).map((s) => s.y));
  const totalTravel = Math.abs(yFinal - y0);

  // First movement: first post-trigger sample that departs y0 by > MOVE_EPS.
  let firstMove = null;
  for (const s of post) {
    if (Math.abs(s.y - y0) > MOVE_EPS) { firstMove = s; break; }
  }
  // Settle: last sample that is still > SETTLE_EPS from yFinal; done = next sample.
  let settleT = null;
  for (let i = post.length - 1; i >= 0; i--) {
    if (Math.abs(post[i].y - yFinal) > SETTLE_EPS) {
      settleT = post[Math.min(i + 1, post.length - 1)].t;
      break;
    }
  }
  // Frame cadence during the moving window (firstMove..settle): inter-sample dt.
  const moving = post.filter((s) => firstMove && s.t >= firstMove.t && (settleT == null || s.t <= settleT));
  const dts = [];
  for (let i = 1; i < moving.length; i++) dts.push(moving[i].t - moving[i - 1].t);

  return {
    y0: round(y0),
    yFinal: round(yFinal),
    totalTravelPx: round(totalTravel),
    firstMoveLatencyMs: firstMove ? round(firstMove.t - t0) : null,
    settleT: settleT != null ? round(settleT - t0) : null,
    transitionDurationMs: firstMove && settleT != null ? round(settleT - firstMove.t) : null,
    frames: moving.length,
    frameDtMs: dts.length ? { min: round(Math.min(...dts)), median: round(median(dts)), max: round(Math.max(...dts)), p95: round(percentile(dts, 95)) } : null,
    maxFrameGapMs: dts.length ? round(Math.max(...dts)) : null,
  };
}

export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function percentile(xs, p) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return s[i];
}
export function round(x) { return x == null || Number.isNaN(x) ? null : Math.round(x * 10) / 10; }
