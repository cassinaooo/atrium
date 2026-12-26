// Diplomatic OCR of single-page PDFs with Vertex AI Gemini 2.5 Pro (the most
// capable Gemini reachable with this project's credentials — 3.x is not served
// here). One request per page, page PDF inline (a full scan page is only
// ~1.3k document tokens).
//
//   export TOKEN=$(gcloud auth print-access-token)   # or let the script shell out
//   node scripts/troye-pipeline/ocr.mjs --work ~/troye-work [--concurrency 4]
//
// Reads  <work>/pages/page-NNN.pdf
// Writes <work>/ocr/page-NNN.txt   (idempotent — existing non-empty files skipped)
//
// Output contract (consumed by the Claude correction pass):
//   - paragraphs separated by one blank line
//   - first paragraph may carry a "[CONT] " prefix (continues previous page)
//   - non-text pages are exactly "[NO_TEXT] <description>"
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = "gemini-2.5-pro";
const PROJECT = process.env.VERTEX_PROJECT_ID || "";
const ENDPOINT = `https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-central1/publishers/google/models/${MODEL}:generateContent`;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const workDir = arg("work");
const concurrency = Number(arg("concurrency", "4"));
if (!workDir) {
  console.error("usage: ocr.mjs --work <workdir> [--concurrency 4]");
  process.exit(1);
}

const pagesDir = path.join(workDir, "pages");
const ocrDir = path.join(workDir, "ocr");
fs.mkdirSync(ocrDir, { recursive: true });

const token =
  process.env.TOKEN ??
  execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();

const styleSample = fs.readFileSync(path.join(HERE, "prompts/style-sample.txt"), "utf8");
const prompt = fs
  .readFileSync(path.join(HERE, "prompts/ocr.md"), "utf8")
  .replace("{{STYLE_SAMPLE}}", styleSample);

async function ocrPage(pdfFile) {
  const body = {
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: "application/pdf",
              data: fs.readFileSync(path.join(pagesDir, pdfFile)).toString("base64"),
            },
          },
          { text: prompt },
        ],
      },
    ],
    generationConfig: { maxOutputTokens: 32000, temperature: 0 },
  };

  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, attempt * 15000));
      continue;
    }
    if (!res.ok) throw new Error(`${pdfFile}: HTTP ${res.status} ${await res.text()}`);
    const json = await res.json();
    const cand = json.candidates?.[0];
    const text = cand?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (cand?.finishReason === "STOP" && text.trim()) {
      return { text: text.trim(), usage: json.usageMetadata };
    }
    // MAX_TOKENS / empty — retry (thinking can eat the budget on a bad sample)
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`${pdfFile}: no usable response after retries`);
}

const pending = fs
  .readdirSync(pagesDir)
  .filter((f) => f.endsWith(".pdf"))
  .sort()
  .filter((f) => {
    const out = path.join(ocrDir, f.replace(/\.pdf$/, ".txt"));
    return !(fs.existsSync(out) && fs.statSync(out).size > 0);
  });

console.log(`${pending.length} pages to OCR (model: ${MODEL})`);
let inTokens = 0;
let outTokens = 0;
let failed = 0;

async function worker(queue) {
  for (;;) {
    const pdfFile = queue.shift();
    if (!pdfFile) return;
    try {
      const { text, usage } = await ocrPage(pdfFile);
      fs.writeFileSync(path.join(ocrDir, pdfFile.replace(/\.pdf$/, ".txt")), text + "\n");
      inTokens += usage?.promptTokenCount ?? 0;
      outTokens += (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
      console.log(`${pdfFile} ok (${text.length} chars)`);
    } catch (err) {
      failed++;
      console.error(String(err));
    }
  }
}

const queue = [...pending];
await Promise.all(Array.from({ length: concurrency }, () => worker(queue)));
console.log(`done — tokens in:${inTokens} out:${outTokens}, failed:${failed}`);
if (failed > 0) process.exit(1);
