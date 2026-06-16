#!/usr/bin/env node
// Ground-truth check for sentence-seek timing: transcribe a synthesized TTS clip
// into PER-SENTENCE timestamps via Vertex Gemini, so the seek `target` recorded in
// window.__seekLog (see src/lib/seek-debug.ts) can be compared against where each
// sentence ACTUALLY starts in the audio.
//
// Usage:
//   gcloud auth print-access-token | ...   (uses the active gcloud identity)
//   node scripts/asr-timestamps.mjs <audio-file> [--seek <sec>] [--mime audio/mp4]
//
//   <audio-file>  a clip downloaded from /api/snippets/<id>/tts?seg=<n> (audio/mp4),
//                 or any wav/mp3/aac/flac/ogg.
//   --seek <sec>  optional: the target timestamp you seeked to — the script prints
//                 which sentence that lands in, so you can see if it matched.
//
// Get the access token from gcloud (the claude-vps SA has aiplatform access):
//   the script shells out to `gcloud auth print-access-token`.
//
// Note: Gemini audio timestamps are approximate (good to ~0.2–0.5s), not
// frame-exact — they're a sanity check on which SENTENCE a seek lands in, not a
// sample-accurate oracle.

import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const PROJECT = "reader-app-496702";
const LOCATION = "us-central1";
const MODEL = "gemini-2.5-flash";

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.error("usage: node scripts/asr-timestamps.mjs <audio-file> [--seek <sec>] [--mime audio/mp4]");
  process.exit(2);
}
const mime = arg("--mime", "audio/mp4");
const seekAt = arg("--seek", null);

const audioB64 = readFileSync(file).toString("base64");
const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();

const prompt =
  "This is a single text-to-speech audio clip of one paragraph. Transcribe it and " +
  "split into SENTENCES in spoken order. For each sentence return its text and the " +
  "start and end time in SECONDS from the very beginning of THIS clip (the clip " +
  "starts at 0). Be as accurate as you can about the start times.";

const body = {
  contents: [
    {
      role: "user",
      parts: [{ inlineData: { mimeType: mime, data: audioB64 } }, { text: prompt }],
    },
  ],
  generationConfig: {
    temperature: 0,
    responseMimeType: "application/json",
    responseSchema: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING" },
          startSec: { type: "NUMBER" },
          endSec: { type: "NUMBER" },
        },
        required: ["text", "startSec", "endSec"],
      },
    },
  },
};

const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`;

const res = await fetch(url, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
if (!res.ok) {
  console.error(`Vertex error ${res.status}:`, (await res.text()).slice(0, 800));
  process.exit(1);
}
const json = await res.json();
const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "";
let sentences;
try {
  sentences = JSON.parse(text);
} catch {
  console.error("Could not parse model output as JSON:\n", text.slice(0, 800));
  process.exit(1);
}

console.log(`\nGround-truth sentence timestamps for ${file}:\n`);
for (let i = 0; i < sentences.length; i++) {
  const s = sentences[i];
  console.log(`  [${i}] ${s.startSec.toFixed(2)}s – ${s.endSec.toFixed(2)}s  "${(s.text || "").trim()}"`);
}

if (seekAt != null) {
  const t = Number(seekAt);
  const hit = sentences.findIndex((s) => t >= s.startSec && t < s.endSec);
  console.log(`\nSeek target ${t.toFixed(2)}s lands in: ${hit >= 0 ? `sentence [${hit}] "${sentences[hit].text.trim()}"` : "(before/after all sentences)"}`);
}
