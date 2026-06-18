// Transcribe a short audio slice with Gemini 2.5 Flash (Vertex) to VERIFY the
// slice CONTENT matches the aligned word. NOT a timing oracle (Gemini timestamps
// wobble) — content check only. Usage: node asr.mjs <wavfile>
import fs from "fs";
import { execSync } from "child_process";
const wav = process.argv[2];
const PROJECT = "reader-app-496702", LOCATION = "us-central1", MODEL = "gemini-2.5-flash";
const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();
const b64 = fs.readFileSync(wav).toString("base64");
const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`;
const body = {
  contents: [{ role: "user", parts: [
    { text: "Transcribe the speech in this audio clip VERBATIM. Output only the words, lowercase, no punctuation, no commentary." },
    { inlineData: { mimeType: "audio/wav", data: b64 } },
  ] }],
  generationConfig: { temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
};
const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
if (!res.ok) { console.error("HTTP", res.status, (await res.text()).slice(0, 400)); process.exit(1); }
const j = await res.json();
const txt = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join(" ").trim();
console.log(txt.replace(/\s+/g, " "));
