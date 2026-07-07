// Burns word-timed tiktok-style captions onto the focus demo.
//
// The in-page caption overlay paced word chunks by a chars-per-second
// ESTIMATE and drifted from the spoken words (owner's catch). This tool
// aligns for real: it sends the demo's own audio to Gemini together with the
// KNOWN transcript (constrained alignment), gets per-word start times back,
// groups words into 3-word chunks, writes an ASS subtitle track (Montserrat
// ExtraBold, yellow, black outline — the owner's caption style), and burns it
// with ffmpeg's libass. Verify the result by sending the FINISHED video back
// to Gemini and asking whether captions match the speech (see PR notes).
//
// Run: node scripts/landing-demo/align-captions.mjs <in.mp4> <out.mp4> "<transcript…>"

import { execFileSync, execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [IN, OUT, TRANSCRIPT, START] = process.argv.slice(2);
if (!IN || !OUT || !TRANSCRIPT || !START) throw new Error("usage: align-captions.mjs <in.mp4> <out.mp4> <transcript> <narration-start-seconds>");
const startS = Number(START);
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
const PROJECT = "reader-app-496702";

/* ------------------------- word-level alignment --------------------------- */
const wav = `${OUT_DIR}/align-audio.wav`;
execFileSync(FFMPEG, ["-y", "-i", IN, "-vn", "-ac", "1", "-ar", "16000", wav], { stdio: "ignore" });
const b64 = Buffer.from(await import("node:fs").then((m) => m.readFileSync(wav))).toString("base64");

const prompt = `The attached audio contains this exact narration, which STARTS at
approximately ${startS.toFixed(1)} seconds (silence and UI sounds before that):
"""${TRANSCRIPT}"""
Align it: return STRICT JSON — an array of {"w": word, "t": start_time_seconds}
for EVERY word of the transcript in order, with t as precise as you can
(decimals), on the FULL-audio clock (so the first word is near ${startS.toFixed(1)}).
No prose, no markdown fences, JSON only.`;

const req = {
  contents: [{ role: "user", parts: [
    { inlineData: { mimeType: "audio/wav", data: b64 } },
    { text: prompt },
  ]}],
  generationConfig: { temperature: 0, responseMimeType: "application/json" },
};
writeFileSync(`${OUT_DIR}/align-req.json`, JSON.stringify(req));
const token = execSync("gcloud auth print-access-token").toString().trim();
const resp = execSync(
  `curl -s -X POST "https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent" ` +
  `-H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d @${OUT_DIR}/align-req.json`,
  { maxBuffer: 64 * 1024 * 1024 },
).toString();
const aligned = JSON.parse(JSON.parse(resp).candidates[0].content.parts[0].text);
if (!Array.isArray(aligned) || aligned.length < 10) throw new Error("alignment came back malformed");
// The TEXT comes from OUR transcript verbatim — the model once returned an
// altered word ("him" for "it") which got burned into the captions. Only the
// TIMES are taken from the alignment, matched by index (with a scale-map
// fallback if the counts drift).
const myWords = TRANSCRIPT.split(/\s+/).filter(Boolean);
const words = myWords.map((w, i) => {
  const j = aligned.length === myWords.length ? i : Math.round((i * (aligned.length - 1)) / (myWords.length - 1));
  return { w, t: Number(aligned[j].t) };
});
// Anchor guard: the producer KNOWS the narration start (marks) — if the
// model dropped the global offset (it once returned first-word t=0), shift
// the whole timeline onto the anchor.
const drift = startS - words[0].t;
if (Math.abs(drift) > 0.75) {
  console.log(`anchor drift ${drift.toFixed(2)}s — shifting all times`);
  for (const w of words) w.t += drift;
}
console.log(`aligned ${words.length} words (${aligned.length} returned), first @${words[0].t.toFixed(2)}s, last @${words[words.length - 1].t.toFixed(2)}s`);

/* ----------------------------- chunk & style ------------------------------ */
const CHUNK = 3;
const chunks = [];
for (let i = 0; i < words.length; i += CHUNK) {
  const grp = words.slice(i, i + CHUNK);
  const end = words[i + CHUNK]?.t ?? grp[grp.length - 1].t + 1.4;
  chunks.push({ text: grp.map((w) => w.w).join(" "), start: grp[0].t, end });
}
const ts = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(2).padStart(5, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
};
// Video is 1178 wide (3× of 393 CSS px); 25 CSS px ≈ 75 script px. Yellow
// #ffd83d = ASS &H003DD8FF (BGR), black outline ~7 (≈2.5 CSS px at 3×).
const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1178
PlayResY: 2548

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Tik,Montserrat,75,&H003DD8FF,&H003DD8FF,&H00000000,&H00000000,-1,0,0,0,100,100,0.5,0,1,7,0,2,60,60,430,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${chunks.map((c) => `Dialogue: 0,${ts(c.start)},${ts(c.end)},Tik,,0,0,0,,${c.text.replace(/,/g, "\\,")}`).join("\n")}
`;
const assPath = `${OUT_DIR}/captions.ass`;
writeFileSync(assPath, ass);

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
