#!/usr/bin/env node
// Ground-truth audio analysis WITHOUT trusting any model: decode a clip to PCM in
// Chromium (which decodes AAC/fMP4) and find the real inter-sentence PAUSES by RMS
// amplitude. Prints the AUTHORITATIVE duration (AudioBuffer.duration) and the
// silence-gap positions — so we can check whether Gemini's ASR timestamps OR our
// char-weighted sentence estimate match where the audio actually pauses.
//
// Usage: node scripts/audio-boundaries.mjs <clip.m4a> [--win 0.03] [--minGap 0.22] [--k 0.28]
//   --win    RMS window seconds (default 0.03)
//   --minGap min silence run to count as a boundary, seconds (default 0.22)
//   --k      silence threshold as a fraction of the loud-level (p70) (default 0.28)

import { chromium } from "@playwright/test";
import fs from "fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/audio-boundaries.mjs <clip.m4a> [--win s] [--minGap s] [--k f]");
  process.exit(2);
}
const argNum = (name, def) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : def;
};
const WIN = argNum("--win", 0.03);
const MINGAP = argNum("--minGap", 0.22);
const K = argNum("--k", 0.28);
const bytes = fs.readFileSync(file);

const browser = await chromium.launch();
const page = await browser.newPage();
await page.route("https://clip.local/a.m4a", (r) =>
  r.fulfill({ status: 200, contentType: "audio/mp4", body: bytes })
);
const out = await page.evaluate(
  async ({ WIN, MINGAP, K }) => {
    const resp = await fetch("https://clip.local/a.m4a");
    const buf = await resp.arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const audio = await ctx.decodeAudioData(buf);
    const sr = audio.sampleRate;
    const ch = audio.getChannelData(0);
    const win = Math.max(1, Math.floor(sr * WIN));
    const env = [];
    for (let i = 0; i < ch.length; i += win) {
      const end = Math.min(i + win, ch.length);
      let s = 0;
      for (let j = i; j < end; j++) s += ch[j] * ch[j];
      env.push(Math.sqrt(s / (end - i)));
    }
    const sorted = [...env].sort((a, b) => a - b);
    const p70 = sorted[Math.floor(sorted.length * 0.7)] || 0; // representative "loud" level
    const thresh = p70 * K;
    const minRun = Math.ceil(MINGAP / WIN);
    const gaps = [];
    let runStart = -1;
    for (let i = 0; i <= env.length; i++) {
      const quiet = i < env.length && env[i] < thresh;
      if (quiet) {
        if (runStart < 0) runStart = i;
      } else if (runStart >= 0) {
        if (i - runStart >= minRun) {
          // The NEXT sentence starts at the END of the pause.
          gaps.push({ pauseStart: +(runStart * WIN).toFixed(2), nextStarts: +(i * WIN).toFixed(2) });
        }
        runStart = -1;
      }
    }
    return { duration: +audio.duration.toFixed(2), sampleRate: sr, p70: +p70.toFixed(4), thresh: +thresh.toFixed(4), gaps };
  },
  { WIN, MINGAP, K }
);
await browser.close();

console.log(`duration: ${out.duration}s  (sampleRate ${out.sampleRate}, p70 ${out.p70}, thresh ${out.thresh})`);
console.log(`pauses (>= ${MINGAP}s of quiet) — the next sentence starts at 'nextStarts':`);
for (const g of out.gaps) console.log(`  pause ${g.pauseStart}s → next starts ${g.nextStarts}s`);
console.log(`\n${out.gaps.length} pauses detected → ~${out.gaps.length + 1} spoken segments`);
