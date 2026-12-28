#!/usr/bin/env node
// "You clicked X, we played Y starting at timestamp T after S seconds."
//
// Turns a captured sentence-seek session into a human-readable, ground-truthed
// report. For each seek it shows the sentence you CLICKED (from the on-device
// log's text), where playback actually LANDED in the clip's real audio (via a
// Gemini transcription — the clip has no word timestamps, so this is the
// ground truth), the start timestamp, and how long the wait was.
//
// It closes the loop the in-app telemetry can't: the app only knows the
// ESTIMATED start (frac × duration); this script decodes what's ACTUALLY spoken
// at that timestamp, so estimator drift is visible as a number.
//
// USAGE
//   1) On the device, reproduce, then in the console: copy(window.__seekLog)
//      and paste into a file, e.g. /tmp/seeklog.json
//   2) node scripts/seek-explain.mjs /tmp/seeklog.json
//
//   Single seek (no log file):
//     node scripts/seek-explain.mjs --clip <hash|file.m4a> --target 83.5 \
//       [--clicked "the sentence text"] [--elapsed 2280]
//
// CLIP SOURCE: each record's `clip` is the Supabase Storage object key
// (snippet-audio/<hash>.m4a). The script looks for the file in --clips-dir
// (default /tmp/seek-clips), and if absent tries to pull it with the Supabase
// CLI (must be `supabase link`ed to the project; pass --no-pull to disable).
// ASR results are cached per clip hash in /tmp/seek-asr-cache so re-runs are free.
//
// AUTH: Gemini transcription uses `gcloud auth print-access-token` (same as
// scripts/asr-timestamps.mjs / interpret-screenshot). The active identity needs
// aiplatform access.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const PROJECT = process.env.VERTEX_PROJECT_ID || "";
const LOCATION = "us-central1";
const MODEL = "gemini-2.5-flash";
const CLIPS_DIR = argVal("--clips-dir", "/tmp/seek-clips");
const CACHE_DIR = "/tmp/seek-asr-cache";
const NO_PULL = process.argv.includes("--no-pull");
const PREVIEW = 60; // chars of each sentence to show

function argVal(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
function clip(text, n = PREVIEW) {
  const t = (text || "").trim().replace(/\s+/g, " ");
  return t.length > n ? t.slice(0, n) + "…" : t;
}

// ---- assemble the list of seeks to explain -------------------------------
let seeks = [];
const fileArg = process.argv[2];
if (fileArg && !fileArg.startsWith("--")) {
  const raw = JSON.parse(readFileSync(fileArg, "utf8"));
  // A __seekLog dump is an array of records. Explain the ones that actually
  // landed somewhere (immediate seeks + resolved deferred seeks have a target);
  // a bare "deferred"/"tap" record is the request, its "resolved" twin is the landing.
  seeks = (Array.isArray(raw) ? raw : [raw])
    .filter((r) => r && (r.kind === "immediate" || r.kind === "resolved" || r.kind === "scrub-commit") && r.target != null)
    .map((r) => ({ clip: r.clip, target: r.target, clicked: r.text, elapsedMs: r.elapsedMs, seg: r.seg, sentence: r.sentence, kind: r.kind }));
} else {
  const c = argVal("--clip", null);
  const target = argVal("--target", null);
  if (!c || target == null) {
    console.error("usage: node scripts/seek-explain.mjs <seeklog.json>\n   or: node scripts/seek-explain.mjs --clip <hash|file> --target <sec> [--clicked \"text\"] [--elapsed <ms>]");
    process.exit(2);
  }
  seeks = [{ clip: c, target: Number(target), clicked: argVal("--clicked", null), elapsedMs: argVal("--elapsed", null), seg: "?", sentence: "?", kind: "single" }];
}
if (seeks.length === 0) {
  console.error("No landed seeks found (need a record with kind immediate/resolved and a target).");
  process.exit(1);
}

// ---- resolve + transcribe each unique clip (cached) ----------------------
mkdirSync(CACHE_DIR, { recursive: true });

function clipFile(ref) {
  // `ref` is a hash, a hash.m4a, or a path to a local file.
  if (ref && (ref.endsWith(".m4a") || ref.includes("/")) && existsSync(ref)) return ref;
  const hash = ref.replace(/\.m4a$/, "");
  const local = join(CLIPS_DIR, `${hash}.m4a`);
  if (existsSync(local)) return local;
  if (NO_PULL) throw new Error(`clip ${hash} not found in ${CLIPS_DIR} (and --no-pull set)`);
  mkdirSync(CLIPS_DIR, { recursive: true });
  console.error(`  · pulling clip ${hash.slice(0, 12)}… from Supabase Storage`);
  execSync(`supabase storage cp "ss:///snippet-audio/${hash}.m4a" "${local}" --linked --experimental`, { stdio: "pipe" });
  return local;
}

async function transcribe(ref) {
  const hash = (ref.split("/").pop() || ref).replace(/\.m4a$/, "");
  const cacheFile = join(CACHE_DIR, `${hash}.json`);
  if (existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, "utf8"));
  const file = clipFile(ref);
  const audioB64 = readFileSync(file).toString("base64");
  const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();
  const prompt =
    "This is a single text-to-speech audio clip of one paragraph. Transcribe it and " +
    "split into SENTENCES in spoken order. For each sentence return its text and the " +
    "start and end time in SECONDS from the very beginning of THIS clip (starts at 0). " +
    "Be as accurate as you can about the start times.";
  const body = {
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/mp4", data: audioB64 } }, { text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: {
        type: "ARRAY",
        items: { type: "OBJECT", properties: { text: { type: "STRING" }, startSec: { type: "NUMBER" }, endSec: { type: "NUMBER" } }, required: ["text", "startSec", "endSec"] },
      },
    },
  };
  const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`;
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Vertex error ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "";
  const sentences = JSON.parse(text);
  writeFileSync(cacheFile, JSON.stringify(sentences));
  return sentences;
}

// ---- report --------------------------------------------------------------
console.log(`\nExplaining ${seeks.length} seek${seeks.length === 1 ? "" : "s"} (ground truth via Gemini ASR — ~0.2–0.5s precision):\n`);
for (const s of seeks) {
  let played = null;
  let drift = null;
  try {
    const sentences = await transcribe(s.clip);
    const idx = sentences.findIndex((x) => s.target >= x.startSec && s.target < x.endSec);
    if (idx >= 0) {
      played = sentences[idx];
      drift = s.target - played.startSec;
    }
  } catch (e) {
    console.log(`  ⚠ could not transcribe clip ${String(s.clip).slice(0, 12)}…: ${e.message}`);
  }
  const T = Number(s.target).toFixed(1);
  const S = s.elapsedMs != null ? ` after ${(Number(s.elapsedMs) / 1000).toFixed(1)}s` : "";
  console.log(`• seg=${s.seg} s=${s.sentence} (${s.kind})`);
  if (s.clicked) console.log(`    you clicked:  "${clip(s.clicked)}"`);
  if (played) {
    const driftNote = Math.abs(drift) <= 1.0 ? "on target" : `${drift > 0 ? "+" : ""}${drift.toFixed(1)}s into this sentence`;
    console.log(`    we played:    "${clip(played.text)}"`);
    console.log(`    starting at ${T}s${S}  (real sentence starts ${played.startSec.toFixed(1)}s → ${driftNote})`);
  } else {
    console.log(`    we played:    (no transcript) starting at ${T}s${S}`);
  }
  console.log();
}
