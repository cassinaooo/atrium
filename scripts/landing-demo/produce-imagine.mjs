// Produces the USE YOUR IMAGINATION video for the screen-reader landing row:
// scene 1 — the branded card (warm paper, wordmark, the joke headline) holds
// while the recorded Orca session plays; scene 2 — the tagline title drop
// (matching every other demo), with the music swelling in underneath as the
// session audio ends.
//
// Run: node scripts/landing-demo/produce-imagine.mjs <session-audio> [music.mp3]

import { chromium } from "playwright";
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const AUDIO = process.argv[2];
if (!AUDIO) throw new Error("usage: produce-imagine.mjs <session-audio> [music]");
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const MUSIC = process.argv[3] ?? process.env.MUSIC ?? `${OUT_DIR}/music.mp3`;
const MUSIC_FROM = Number(process.env.MUSIC_FROM ?? 120);
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
const FFPROBE = FFMPEG.replace(/ffmpeg$/, "ffprobe");

const audioDur = Number(
  execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", AUDIO]).toString(),
);
const CARD_S = 4.2;
const durFinal = audioDur + CARD_S;

/* ------------------------------- the stills -------------------------------- */
const mark = readFileSync(new URL("../../landing/media/atrium-mark.svg", import.meta.url), "utf8")
  .replace(/"/g, "'");
const shell = (inner) => `
<body style="margin:0;width:786px;height:1700px;background:#fdfaf7;display:flex;
             flex-direction:column;align-items:center;justify-content:center;gap:34px;
             font-family:-apple-system,'Segoe UI',sans-serif;text-align:center;">${inner}</body>`;
const sceneMain = shell(`
  <div style="width:120px;height:120px">${mark}</div>
  <div style="font:600 40px sans-serif;color:#262219;letter-spacing:.04em">Atrium</div>
  <div style="font:800 64px/1.2 sans-serif;color:#262219;letter-spacing:.05em;max-width:9em">
    USE YOUR<br>IMAGINATION
  </div>
  <div style="font:400 26px sans-serif;color:#58503f;max-width:18em">
    a real screen-reader session, recorded as heard
  </div>`);
const sceneCard = shell(`
  <div style="font:600 76px Georgia,serif;color:#262219">Atrium</div>
  <div style="font:400 34px Georgia,serif;color:#6b6255">
    <span style="color:#a75e0c">Listen</span> to the things you meant to read.</div>`);

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 786, height: 1700 } });
await p.setContent(sceneMain);
await p.waitForTimeout(250);
await p.screenshot({ path: `${OUT_DIR}/imagine-still.png` });
await p.setContent(sceneCard);
await p.waitForTimeout(250);
await p.screenshot({ path: `${OUT_DIR}/imagine-card.png` });
await b.close();

/* --------------------------- the two-scene video --------------------------- */
const hasMusic = existsSync(MUSIC) && (() => {
  try {
    return Number(execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", MUSIC]).toString()) > 0;
  } catch { return false; }
})();
if (!hasMusic) console.log("NOTE: no usable music — title drop lands dry");

// Music enters only for the title drop (the session is wall-to-wall speech):
// fade-in starts just before the card, carries through it, fades at the end.
const musIn = Math.max(0, audioDur - 1.2);
const inputs = [
  "-loop", "1", "-t", String(audioDur.toFixed(2)), "-i", `${OUT_DIR}/imagine-still.png`,
  "-loop", "1", "-t", String(CARD_S), "-i", `${OUT_DIR}/imagine-card.png`,
  "-i", AUDIO,
  ...(hasMusic ? ["-ss", String(MUSIC_FROM), "-t", String(durFinal + 1), "-i", MUSIC] : []),
];
const F = [
  `[0:v][1:v]concat=n=2:v=1,fps=25,format=yuv420p[v]`,
  `[2:a]apad[sess]`,
  ...(hasMusic
    ? [
        `[3:a]lowpass=f=3200,volume=0.05,afade=t=in:st=${musIn.toFixed(2)}:d=1.6,` +
        `afade=t=out:st=${(durFinal - 1.6).toFixed(2)}:d=1.6,apad[mus]`,
        `[sess][mus]amix=inputs=2:normalize=0,atrim=end=${durFinal.toFixed(2)}[a]`,
      ]
    : [`[sess]atrim=end=${durFinal.toFixed(2)}[a]`]),
];
const OUT = `${OUT_DIR}/imagine-demo.mp4`;
execFileSync(FFMPEG, [
  "-y", ...inputs,
  "-filter_complex", F.join(";"),
  "-map", "[v]", "-map", "[a]",
  "-c:v", "libx264", "-tune", "stillimage", "-crf", "26", "-preset", "veryfast",
  "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ac", "1",
  "-movflags", "+faststart",
  OUT,
], { stdio: ["ignore", "ignore", "inherit"] });
console.log(`Final: ${OUT} (${durFinal.toFixed(1)}s)`);
