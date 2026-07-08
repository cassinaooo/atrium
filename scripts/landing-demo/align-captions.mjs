// Burns word-timed tiktok-style captions onto the focus demo.
//
// The in-page caption overlay paced word chunks by a chars-per-second
// ESTIMATE and drifted from the spoken words (owner's catch). Aligning the
// FINISHED MIX drifted too (model offset guessing), and so did aligning the
// whole clean TTS wav in one call: the performed [sigh]/[gasp] tags and the
// long dialogue pauses aren't transcript words, and Gemini compressed the
// timeline around them (~11s early by the last paragraph). So alignment now
// runs PER SEGMENT: the producer's manifest (tts-<name>-manifest.json) pins
// each paragraph clip's exact start inside the narration, each short clip is
// aligned alone against its own paragraph (constrained: our words, their
// times), and clip-local times are shifted by KNOWN offsets — cross-paragraph
// drift is structurally impossible.
//
// Words are grouped into 3-word chunks, styled as ASS (Montserrat ExtraBold,
// yellow, black outline — the owner's caption style), burned with libass, and
// the same chunks are written as a VTT next to the output. Verify by sending
// the FINISHED video back to Gemini (watch+listen).
//
// Run: node scripts/landing-demo/align-captions.mjs <in.mp4> <out.mp4> \
//        "<transcript…>" <narration-start-s> <tts-manifest.json> [end-cutoff-s]
// The transcript's blank-line paragraphs must match the manifest's segments
// 1:1. end-cutoff = the title card: chunks past it are dropped (never burn
// captions over the card; the narration is fading out there anyway).

import { execFileSync, execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const [IN, OUT, TRANSCRIPT, START, MANIFEST, END] = process.argv.slice(2);
if (!IN || !OUT || !TRANSCRIPT || !START || !MANIFEST)
  throw new Error("usage: align-captions.mjs <in.mp4> <out.mp4> <transcript> <narration-start-seconds> <tts-manifest.json> [end-cutoff-seconds]");
const startS = Number(START);
const endS = END ? Number(END) : null;
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
const PROJECT = "reader-app-496702";

/* --------------------- per-segment word-level alignment ------------------- */
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
const paras = TRANSCRIPT.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
if (paras.length !== manifest.segs.length)
  throw new Error(`transcript has ${paras.length} paragraphs but the manifest has ${manifest.segs.length} segments`);

const token = execSync("gcloud auth print-access-token").toString().trim();
async function alignClip(file, text, i) {
  const wav = `${OUT_DIR}/align-clip.wav`;
  execFileSync(FFMPEG, ["-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", wav], { stdio: "ignore" });
  const prompt = `The attached audio is one clean text-to-speech clip speaking exactly this text
(any sighs/gasps/pauses you hear are performed, not words):
"""${text}"""
Align it: return STRICT JSON — an array of {"w": word, "t": start_time_seconds}
for EVERY word of the text in order, t relative to the START OF THIS CLIP, as
precise as you can (decimals). No prose, no markdown fences, JSON only.`;
  const req = {
    contents: [{ role: "user", parts: [
      { inlineData: { mimeType: "audio/wav", data: readFileSync(wav).toString("base64") } },
      { text: prompt },
    ]}],
    generationConfig: { temperature: 0, responseMimeType: "application/json" },
  };
  writeFileSync(`${OUT_DIR}/align-req.json`, JSON.stringify(req));
  const resp = execSync(
    `curl -s -X POST "https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent" ` +
    `-H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d @${OUT_DIR}/align-req.json`,
    { maxBuffer: 64 * 1024 * 1024 },
  ).toString();
  const aligned = JSON.parse(JSON.parse(resp).candidates[0].content.parts[0].text);
  if (!Array.isArray(aligned) || !aligned.length) throw new Error(`segment ${i}: alignment came back malformed`);
  // The TEXT comes from OUR transcript verbatim — the model once returned an
  // altered word which got burned into the captions. Only the TIMES are taken,
  // matched by index (scale-map fallback if the counts drift).
  const myWords = text.split(/\s+/).filter(Boolean);
  return myWords.map((w, k) => {
    const j = aligned.length === myWords.length ? k : Math.round((k * (aligned.length - 1)) / Math.max(1, myWords.length - 1));
    return { w, t: Math.max(0, Number(aligned[j].t)) };
  });
}

const words = [];
let cum = 0;
for (let i = 0; i < manifest.segs.length; i++) {
  const seg = manifest.segs[i];
  const clipWords = await alignClip(seg.file, paras[i], i);
  // Clip-local → video clock: cum(clip start in the concat) − the producer's
  // start trim + the known narration start. Clamp within the clip so a noisy
  // time can never spill into a neighbouring paragraph.
  for (const w of clipWords) {
    const t = startS + cum - (manifest.audioOffset ?? 0) + Math.min(w.t, seg.dur - 0.05);
    words.push({ w: w.w, t });
  }
  console.log(`seg ${i}: ${clipWords.length} words @${(startS + cum - (manifest.audioOffset ?? 0)).toFixed(2)}s+`);
  cum += seg.dur;
}
console.log(`aligned ${words.length} words, first @${words[0].t.toFixed(2)}s, last @${words[words.length - 1].t.toFixed(2)}s`);

/* ----------------------------- chunk & style ------------------------------ */
const CHUNK = 3;
let chunks = [];
for (let i = 0; i < words.length; i += CHUNK) {
  const grp = words.slice(i, i + CHUNK);
  const end = words[i + CHUNK]?.t ?? grp[grp.length - 1].t + 1.4;
  chunks.push({ text: grp.map((w) => w.w).join(" "), start: grp[0].t, end });
}
if (endS != null) {
  const before = chunks.length;
  chunks = chunks
    .filter((c) => c.start < endS)
    .map((c) => ({ ...c, end: Math.min(c.end, endS) }));
  console.log(`end cutoff ${endS.toFixed(2)}s: ${before - chunks.length} chunks dropped`);
}
const ts = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(2).padStart(5, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
};
// Video is 1178 wide (3× of 393 CSS px); 25 CSS px ≈ 75 script px. Yellow
// #ffd83d = ASS &H003DD8FF (BGR), black outline ~7 (≈2.5 CSS px at 3×).
// Dialogue Text is the LAST field — parsers split only the first 9 commas, so
// raw commas need NO escaping (escaping once burned a literal 'word\,').
const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1178
PlayResY: 2548

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Tik,Montserrat,75,&H003DD8FF,&H003DD8FF,&H00000000,&H00000000,-1,0,0,0,100,100,0.5,0,1,7,0,2,60,60,430,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${chunks.map((c) => `Dialogue: 0,${ts(c.start)},${ts(c.end)},Tik,,0,0,0,,${c.text}`).join("\n")}
`;
const assPath = `${OUT_DIR}/captions.ass`;
writeFileSync(assPath, ass);

// The same chunks as WebVTT (the landing row's opt-in captions track).
const vts = (s) => {
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(3).padStart(6, "0");
  return `${String(m).padStart(2, "0")}:${sec}`;
};
const vtt =
  "WEBVTT\n\n" +
  chunks.map((c, i) => `${i + 1}\n${vts(c.start)} --> ${vts(c.end)}\n${c.text}\n`).join("\n");
const vttPath = OUT.replace(/\.mp4$/, ".vtt");
writeFileSync(vttPath, vtt);
console.log(`VTT: ${vttPath} (${chunks.length} cues)`);

/* --------------------------------- burn ----------------------------------- */
const fontsDir = new URL("./assets/", import.meta.url).pathname;
execFileSync(FFMPEG, [
  "-y", "-i", IN,
  "-vf", `ass=${assPath}:fontsdir=${fontsDir}`,
  "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p",
  "-c:a", "copy",
  OUT,
], { stdio: ["ignore", "ignore", "inherit"] });
console.log(`Burned: ${OUT} (${chunks.length} chunks)`);
