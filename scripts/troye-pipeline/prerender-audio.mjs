// Pre-render the book's paragraph clips: Vertex Gemini TTS (the preview model,
// Orion) → s16le PCM → fMP4/AAC via the aligner's bundled encoder CLI (byte-
// identical to the app encoder). One clip per printed paragraph per language.
//
//   node scripts/troye-pipeline/prerender-audio.mjs --work ~/troye-work [--concurrency 4]
//
// Reads  content/books/historyes-of-troye.json  (needs `os` speakable fields —
//        run merge-speakable.mjs first)
// Writes <work>/audio/{enm|pt}/pNNN-K.pcm + .m4a   (idempotent by .m4a presence)
//
// Alignment markers are produced separately by align-clips.py (local aligner
// venv), then everything under <work>/audio is uploaded to the public bucket.
import { execFileSync, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const ENCODER = path.join(REPO, "services/aligner/encoder/encode.mjs");

const MODEL = "gemini-3.1-flash-tts-preview";
const VOICE = "Orion";
const PROJECT = process.env.VERTEX_PROJECT_ID || "";
const ENDPOINT = `https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-central1/publishers/google/models/${MODEL}:generateContent`;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const workDir = arg("work");
const concurrency = Number(arg("concurrency", "4"));
if (!workDir) {
  console.error("usage: prerender-audio.mjs --work <workdir> [--concurrency 4]");
  process.exit(1);
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(REPO, "content/books/historyes-of-troye.json"), "utf8"),
);

const jobs = [];
for (const page of manifest.pages) {
  if (page.blank) continue;
  page.paragraphs.forEach((par, i) => {
    const id = `p${String(page.n).padStart(3, "0")}-${i}`;
    if (!par.os) throw new Error(`${id}: paragraph missing speakable text (os) — run merge-speakable first`);
    jobs.push({ lang: "enm", id, text: par.os });
    jobs.push({ lang: "pt", id, text: par.t });
  });
}

for (const lang of ["enm", "pt"]) fs.mkdirSync(path.join(workDir, "audio", lang), { recursive: true });

function freshToken() {
  return execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
}
let token = freshToken();
let tokenAt = Date.now();

async function synthPcm(text) {
  // Access tokens die ~1h in; refresh proactively (the OCR run learned this).
  if (Date.now() - tokenAt > 40 * 60 * 1000) {
    token = freshToken();
    tokenAt = Date.now();
  }
  const body = {
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
    },
  };
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      token = freshToken();
      tokenAt = Date.now();
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, attempt * 20000));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    const json = await res.json();
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const chunks = parts
      .filter((p) => p.inlineData?.data)
      .map((p) => Buffer.from(p.inlineData.data, "base64"));
    if (chunks.length) return Buffer.concat(chunks);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("no audio after retries");
}

function encodeFmp4(pcm) {
  return new Promise((resolve, reject) => {
    const child = execFile("node", [ENCODER], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
    child.stdin.write(pcm);
    child.stdin.end();
  });
}

const pending = jobs.filter(
  (j) => !fs.existsSync(path.join(workDir, "audio", j.lang, `${j.id}.m4a`)),
);
console.log(`${jobs.length} clips total, ${pending.length} to render (model ${MODEL}, voice ${VOICE})`);

let failed = 0;
let secs = 0;
async function worker(queue) {
  for (;;) {
    const job = queue.shift();
    if (!job) return;
    try {
      const pcm = await synthPcm(job.text);
      const m4a = await encodeFmp4(pcm);
      fs.writeFileSync(path.join(workDir, "audio", job.lang, `${job.id}.pcm`), pcm);
      fs.writeFileSync(path.join(workDir, "audio", job.lang, `${job.id}.m4a`), m4a);
      const dur = pcm.length / 2 / 24000;
      secs += dur;
      console.log(`${job.lang}/${job.id} ok (${dur.toFixed(1)}s, ${m4a.length} bytes)`);
    } catch (err) {
      failed++;
      console.error(`${job.lang}/${job.id} FAILED: ${String(err).slice(0, 200)}`);
    }
  }
}

const queue = [...pending];
await Promise.all(Array.from({ length: concurrency }, () => worker(queue)));
console.log(`done — ${(secs / 60).toFixed(1)} min of audio rendered, failed:${failed}`);
if (failed > 0) process.exit(1);
