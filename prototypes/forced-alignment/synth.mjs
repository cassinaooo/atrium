// Direct Vertex Gemini TTS synthesis (matches src/lib/tts.ts request body):
// Orion voice, returns raw PCM. Writes <out>.pcm + prints rate/bytes/duration.
// Usage: node synth.mjs <textfile> <outprefix> [--token TOK]
import fs from "fs";
import { execSync } from "child_process";

const [textfile, outprefix] = process.argv.slice(2);
const PROJECT = process.env.VERTEX_PROJECT_ID || "reader-app-496702";
const LOCATION = "us-central1";
const MODEL = "gemini-3.1-flash-tts-preview";
const VOICE = "Orion";
const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();

const text = fs.readFileSync(textfile, "utf8").trim();
const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`;
const body = {
  contents: [{ role: "user", parts: [{ text }] }],
  generationConfig: {
    responseModalities: ["AUDIO"],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
  },
};

const t0 = Date.now();
const res = await fetch(url, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
if (!res.ok) {
  console.error("HTTP", res.status, res.statusText);
  console.error((await res.text()).slice(0, 1500));
  process.exit(1);
}
const json = await res.json();
const parts = json.candidates?.[0]?.content?.parts ?? [];
const audioParts = parts.filter((p) => p.inlineData?.data);
if (!audioParts.length) {
  console.error("NO AUDIO. Raw response (truncated):");
  console.error(JSON.stringify(json).slice(0, 1500));
  process.exit(1);
}
const mime = audioParts[0].inlineData.mimeType || "audio/L16;rate=24000";
const rateMatch = /rate=(\d+)/.exec(mime);
const rate = rateMatch ? Number(rateMatch[1]) : 24000;
const pcm = Buffer.concat(audioParts.map((p) => Buffer.from(p.inlineData.data, "base64")));
fs.writeFileSync(`${outprefix}.pcm`, pcm);
const seconds = pcm.length / (rate * 2); // 16-bit mono
const finishReason = json.candidates?.[0]?.finishReason;
console.log(JSON.stringify({
  outprefix, mime, rate, parts: parts.length, audioParts: audioParts.length,
  pcmBytes: pcm.length, durationSec: +seconds.toFixed(2), apiSec: +elapsed,
  finishReason, inputChars: text.length,
}));
