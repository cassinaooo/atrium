// Produces the USE YOUR IMAGINATION video for the screen-reader landing row:
// a branded still (warm paper, wordmark, the joke headline, the braille line)
// rendered with Playwright, looped under the recorded Orca session audio —
// so the row is a video like every other row, it just refuses to show a UI.
//
// Run: node scripts/landing-demo/produce-imagine.mjs /path/to/session.wav

import { chromium } from "playwright";
import { execFileSync, execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const AUDIO = process.argv[2];
if (!AUDIO) throw new Error("usage: produce-imagine.mjs <session-audio>");
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();

/* ------------------------------ the still --------------------------------- */
const mark = readFileSync(new URL("../../landing/media/atrium-mark.svg", import.meta.url), "utf8")
  .replace(/"/g, "'");
const html = `
<body style="margin:0;width:786px;height:1700px;background:#fdfaf7;display:flex;
             flex-direction:column;align-items:center;justify-content:center;gap:34px;
             font-family:-apple-system,'Segoe UI',sans-serif;text-align:center;">
  <div style="width:120px;height:120px">${mark}</div>
  <div style="font:600 40px sans-serif;color:#262219;letter-spacing:.04em">Atrium</div>
  <div style="font:800 64px/1.2 sans-serif;color:#262219;letter-spacing:.05em;max-width:9em">
    USE YOUR<br>IMAGINATION
  </div>
  <div style="font:400 34px/1.8 Georgia,serif;color:#58503f;letter-spacing:.06em;max-width:16em">
    ⠠⠗⠑⠁⠙ ⠃⠽ ⠑⠁⠗⠦
  </div>
  <div style="font:400 26px sans-serif;color:#58503f;max-width:18em">
    a real screen-reader session, recorded as heard
  </div>
</body>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 786, height: 1700 } });
await p.setContent(html);
await p.waitForTimeout(300);
const still = `${OUT_DIR}/imagine-still.png`;
await p.screenshot({ path: still });
await b.close();

/* ------------------------------ the video --------------------------------- */
const OUT = `${OUT_DIR}/imagine-demo.mp4`;
execFileSync(FFMPEG, [
  "-y", "-loop", "1", "-i", still, "-i", AUDIO,
  "-c:v", "libx264", "-tune", "stillimage", "-crf", "28", "-preset", "veryfast",
  "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ac", "1",
  "-shortest", "-movflags", "+faststart",
  OUT,
], { stdio: ["ignore", "ignore", "inherit"] });
console.log(`Final: ${OUT}`);
