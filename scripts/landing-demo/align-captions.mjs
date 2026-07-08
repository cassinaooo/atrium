// Burns word-timed tiktok-style captions onto the focus demo.
//
// Word times come from REAL acoustic alignment (whisper-align.py /
// faster-whisper) run on the producer's CLEAN TTS wav, then shifted onto the
// video clock by the known narration start. History of drift lessons, so
// nobody walks back into them:
//   • the in-page overlay paced words by a chars-per-second estimate — drifted;
//   • Gemini "alignment" of the finished mix — drifted (offset guessing);
//   • Gemini per-clip with manifest anchors — STILL drifted ~2s by mid-video
//     (it compresses time around the performed [sigh]/[gasp] pauses, and the
//     m4a container durations under-report the decoded concat positions).
// Whisper hears the actual audio, so pauses/sighs land where they land; only
// its TIMES are used — the burned TEXT is our transcript verbatim.
//
// Words are grouped into 3-word chunks, styled as ASS (Montserrat ExtraBold,
// yellow, black outline — the owner's caption style), burned with libass, and
// the same chunks are written as a VTT next to the output.
//
// Run: node scripts/landing-demo/align-captions.mjs <in.mp4> <out.mp4> \
//        "<transcript…>" <narration-start-s> <clean-tts.wav> [cutoff]
// cutoff: "w45" = caption only the first 45 words (stop at word 46's start —
// e.g. right after the punchline while the narration continues), or a plain
// number of seconds on the video clock.

import { execFileSync, execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [IN, OUT, TRANSCRIPT, START, TTS_WAV, CUTOFF] = process.argv.slice(2);
if (!IN || !OUT || !TRANSCRIPT || !START || !TTS_WAV)
  throw new Error("usage: align-captions.mjs <in.mp4> <out.mp4> <transcript> <narration-start-seconds> <clean-tts.wav> [cutoff|wN]");
const startS = Number(START);
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();

/* ---------------------- acoustic word-level alignment --------------------- */
const txtPath = `${OUT_DIR}/align-transcript.txt`;
writeFileSync(txtPath, TRANSCRIPT.replace(/\s+/g, " ").trim());
const alignScript = new URL("./whisper-align.py", import.meta.url).pathname;
const words = JSON.parse(
  execFileSync("python3", [alignScript, TTS_WAV, txtPath], {
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  }).toString(),
);
for (const w of words) w.t += startS; // clean-wav clock → video clock
console.log(`aligned ${words.length} words, first @${words[0].t.toFixed(2)}s, last @${words[words.length - 1].t.toFixed(2)}s`);

/* ----------------------------- chunk & style ------------------------------ */
let capWords = words;
let endS = null;
if (CUTOFF?.startsWith("w")) {
  const n = Number(CUTOFF.slice(1));
  capWords = words.slice(0, n);
  endS = words[n]?.t ?? null;
  console.log(`caption cutoff after word ${n} (${words[n - 1]?.w}) @${(endS ?? 0).toFixed(2)}s`);
} else if (CUTOFF) {
  endS = Number(CUTOFF);
}
const CHUNK = 3;
// A chunk ends at the next chunk's start, but never lingers more than HOLD
// past its own last word — otherwise a chunk sits on screen through the
// performed [sigh]/pause gaps and reads as desync (the 4s "Inconceivable!").
const HOLD = 1.6;
let chunks = [];
for (let i = 0; i < capWords.length; i += CHUNK) {
  const grp = capWords.slice(i, i + CHUNK);
  const last = grp[grp.length - 1].t;
  const end = Math.min(words[i + CHUNK]?.t ?? last + 1.4, last + HOLD);
  chunks.push({ text: grp.map((w) => w.w).join(" "), start: grp[0].t, end });
}
if (endS != null) {
  const before = chunks.length;
  chunks = chunks
    .filter((c) => c.start < endS)
    .map((c) => ({ ...c, end: Math.min(c.end, endS) }));
  if (before !== chunks.length) console.log(`cutoff dropped ${before - chunks.length} chunks`);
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
