// Rung 3 transport (synth side): stream Gemini TTS (streamGenerateContent SSE) and
// pipe raw 24k PCM to stdout as length-prefixed frames: [uint32 BE len][len bytes].
// 0-length frame = EOS. Logs go to stderr so stdout stays binary-clean.
import fs from "fs";
import { execSync } from "child_process";
const textfile = process.argv[2];
const PROJECT = "reader-app-496702", LOCATION = "us-central1";
const MODEL = "gemini-3.1-flash-tts-preview", VOICE = "Orion";
const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();
const text = fs.readFileSync(textfile, "utf8").trim();
const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:streamGenerateContent?alt=sse`;
const body = { contents: [{ role: "user", parts: [{ text }] }],
  generationConfig: { responseModalities: ["AUDIO"],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } } };
function frame(buf) { const h = Buffer.alloc(4); h.writeUInt32BE(buf.length, 0); process.stdout.write(Buffer.concat([h, buf])); }
const t0 = Date.now();
const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
if (!res.ok) { console.error("HTTP", res.status, (await res.text()).slice(0, 300)); process.exit(1); }
const reader = res.body.getReader(); const dec = new TextDecoder();
let sse = "", first = true, totalBytes = 0;
for (;;) {
  const { done, value } = await reader.read(); if (done) break;
  sse += dec.decode(value, { stream: true });
  let nl;
  while ((nl = sse.indexOf("\n")) >= 0) {
    const line = sse.slice(0, nl); sse = sse.slice(nl + 1);
    if (!line.startsWith("data:")) continue;
    let evt; try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
    const d = evt.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data; if (!d) continue;
    const pcm = Buffer.from(d, "base64"); totalBytes += pcm.length;
    if (first) { first = false; console.error(`TTFA ${((Date.now()-t0)/1000).toFixed(2)}s`); }
    frame(pcm);
  }
}
frame(Buffer.alloc(0)); // EOS
const sec = totalBytes / (24000 * 2);
console.error(`stream done: ${sec.toFixed(1)}s audio in ${((Date.now()-t0)/1000).toFixed(1)}s wall (${(sec/((Date.now()-t0)/1000)).toFixed(1)}x realtime)`);
