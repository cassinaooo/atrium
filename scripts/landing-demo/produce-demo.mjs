// Produces a SHORT feature demo (focus / offline / …) from its raw take +
// marks: red-flash time calibration, the passage's real TTS placed at the
// recorded audio-start (offset-trimmed), the sampled tap at every tap, h264
// mp4. Unlike produce-patio11.mjs there is no 2× pre-app cut and no music bed
// — these rows are product close-ups, the hero demo carries the score.
//
// Music: MUSIC env (default /tmp/landing-demo/music.mp3, ffprobe-validated),
// MUSIC_FROM=120. Two envelopes via MUSIC_MODE:
//   full (default) — the hero's cut: ambience bed in → ZERO under the
//     narration → swells back for the tagline card;
//   end — no bed at all until the card (owner's focus-demo note: no music at
//     the start), music fades in WITH the title drop.
//
// Run: node scripts/landing-demo/produce-demo.mjs <name>   (e.g. focus)

import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const NAME = process.argv[2];
if (!NAME) throw new Error("usage: produce-demo.mjs <name>");
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const MUSIC = process.env.MUSIC ?? `${OUT_DIR}/music.mp3`;
const MUSIC_FROM = Number(process.env.MUSIC_FROM ?? 120);
const MUSIC_MODE = process.env.MUSIC_MODE ?? "full";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
const FFPROBE = FFMPEG.replace(/ffmpeg$/, "ffprobe");

const marks = JSON.parse(readFileSync(`${OUT_DIR}/marks-${NAME}.json`, "utf8"));
const RAW = marks.videoPath;

/* ---------------- calibrate marks against the video (red flash) ----------- */
const probe = execFileSync(FFPROBE, [
  "-f", "lavfi", "-i", `movie=${RAW},signalstats`,
  "-show_entries", "frame=pts_time:frame_tags=lavfi.signalstats.UAVG,lavfi.signalstats.VAVG",
  "-of", "csv=p=0", "-read_intervals", "%+8",
]).toString();
let flashSeen = false;
let contentStartV = null;
for (const line of probe.trim().split("\n")) {
  const [pts, uavg, vavg] = line.split(",").map(Number);
  const red = vavg > 180 && uavg < 110;
  if (red) flashSeen = true;
  else if (flashSeen) { contentStartV = pts; break; }
}
if (contentStartV == null) throw new Error("calibration flash not found");
const v = (ms) => contentStartV + (ms - marks.flashEnd) / 1000;
const fin = (raw) => raw - contentStartV; // no speed remap on the short demos

const durRaw = Number(
  execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", RAW]).toString(),
);
const durFinal = fin(durRaw);
const ttsAt = fin(v(marks.audioStart));
const endCardAt = marks.endCard ? fin(v(marks.endCard)) : durFinal - 2.5;
const tapsAt = marks.taps.map((ms) => fin(v(ms))).filter((t) => t > 0);
console.log(`calibrated: final=${durFinal.toFixed(1)}s tts@${ttsAt.toFixed(2)}s card@${endCardAt.toFixed(2)}s taps=${tapsAt.length}`);

/* --------------------- fetch the passage's real TTS ----------------------- */
// The recorder pins the demo passage's id. NO list fallback: the list sorts
// newest-first, so "latest snippet" is the FILLER seed — mixing its narration
// over the demo passage's visuals (the launch-review bug the owner heard).
const sid = marks.snippetId;
if (!sid) throw new Error("marks.snippetId missing — re-record with the current recorder");
const ttsWav = `${OUT_DIR}/tts-${NAME}.wav`;
{
  const segs = [];
  const seg0 = marks.startSeg ?? 0;
  // Fetch until the route 404s (each dialogue line is its own paragraph =
  // its own clip — a low cap once cut a knock-knock joke off before the
  // punchline). Capped generously for safety.
  for (let seg = seg0; seg <= seg0 + 24; seg++) {
    const r = await fetch(`${BASE_URL}/app/api/snippets/${sid}/tts?seg=${seg}&buffered=1`);
    if (!r.ok) break;
    const f = `${OUT_DIR}/tts-${NAME}-seg${seg}.m4a`;
    writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    segs.push(f);
  }
  if (!segs.length) throw new Error("no TTS segments fetched");
  const inputs = segs.flatMap((f) => ["-i", f]);
  const offset = marks.audioOffset > 0.05 ? `,atrim=start=${marks.audioOffset.toFixed(3)},asetpts=PTS-STARTPTS` : "";
  const graph = segs.map((_, i) => `[${i}:a]`).join("") + `concat=n=${segs.length}:v=0:a=1${offset}[a]`;
  execFileSync(FFMPEG, ["-y", ...inputs, "-filter_complex", graph, "-map", "[a]", ttsWav], { stdio: "ignore" });
  // Manifest for align-captions.mjs: each clip's exact placement in the wav,
  // so caption alignment can run PER SEGMENT (whole-wav alignment drifted —
  // performed [sigh]/[gasp] pauses aren't transcript words, and Gemini
  // compressed the timeline around them).
  const segDur = (f) =>
    Number(execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
  writeFileSync(
    `${OUT_DIR}/tts-${NAME}-manifest.json`,
    JSON.stringify({ audioOffset: marks.audioOffset, segs: segs.map((f) => ({ file: f, dur: segDur(f) })) }, null, 2),
  );
}

/* ------------------------------- the tap ---------------------------------- */
const sampledTap = new URL("./assets/tap.wav", import.meta.url).pathname;
if (!existsSync(sampledTap)) throw new Error("assets/tap.wav missing");

/* ------------------------------ filtergraph -------------------------------- */
// Music: validated audio only (a botched download once left HTML as .mp3).
const hasMusic =
  existsSync(MUSIC) &&
  (() => {
    try {
      const FFPROBE = FFMPEG.replace(/ffmpeg$/, "ffprobe");
      return Number(execSync(`${FFPROBE} -v quiet -show_entries format=duration -of csv=p=0 ${MUSIC}`).toString()) > 0;
    } catch { return false; }
  })();
if (!hasMusic) console.log(`NOTE: no usable music at ${MUSIC} — mixing without the bed`);

const inputs = ["-i", RAW, "-i", ttsWav,
  ...(hasMusic ? ["-ss", String(MUSIC_FROM), "-t", String(durFinal + 1), "-i", MUSIC] : [])];
const tickBase = hasMusic ? 3 : 2;
for (let i = 0; i < tapsAt.length; i++) inputs.push("-i", sampledTap);

const F = [];
F.push(`[0:v]trim=start=${contentStartV},setpts=PTS-STARTPTS,fps=${marks.fps ?? 30},format=yuv420p[v]`);
// TTS fades out UNDER the tagline card (which fades in while it still plays):
// the fade starts almost with the card and is QUICK (owner: faster out) — the
// narration audibly continues a beat past the cue, then drops away.
const ttsFadeOut = Math.max(0, endCardAt - ttsAt + 0.4);
F.push(
  `[1:a]afade=t=in:d=0.3,afade=t=out:st=${ttsFadeOut.toFixed(2)}:d=1.1,` +
  `adelay=${Math.round(ttsAt * 1000)}|${Math.round(ttsAt * 1000)},apad[tts]`,
);
// Music (soundstage: radio in another room, lowpassed). `full` = the hero cut:
// bed in, ZERO under the narration, swell back carrying the title drop.
// `end` = silent until the card, in with the title drop.
if (hasMusic) {
  const T1 = Math.max(0, ttsAt - 0.15);
  const T2 = endCardAt - 0.4;
  // Music ramps in SLOWLY under the card (owner note), so the swell reads as
  // an arrival, not a cut.
  const RAMP = 3.0;
  const env =
    MUSIC_MODE === "end"
      ? `if(lt(t,${T2.toFixed(2)}),0,` +
        `if(lt(t,${(T2 + RAMP).toFixed(2)}),(t-${T2.toFixed(2)})/${RAMP},1))`
      : `if(lt(t,${T1.toFixed(2)}),1,` +
        `if(lt(t,${(T1 + 0.8).toFixed(2)}),1-(t-${T1.toFixed(2)})/0.8,` +
        `if(lt(t,${T2.toFixed(2)}),0,` +
        `if(lt(t,${(T2 + RAMP).toFixed(2)}),(t-${T2.toFixed(2)})/${RAMP},1))))`;
  F.push(
    `[2:a]lowpass=f=3200,volume='0.045*${env}':eval=frame,` +
    (MUSIC_MODE === "end" ? "" : "afade=t=in:d=2,") +
    `afade=t=out:st=${(durFinal - 1.5).toFixed(2)}:d=1.5,apad[mus]`,
  );
}
const tapPads = tapsAt.map((t, i) => {
  const d = Math.round(t * 1000);
  F.push(`[${tickBase + i}:a]adelay=${d}|${d},apad[tp${i}]`);
  return `[tp${i}]`;
});
const mixIns = ["[tts]", ...(hasMusic ? ["[mus]"] : []), ...tapPads];
F.push(`${mixIns.join("")}amix=inputs=${mixIns.length}:normalize=0,atrim=end=${durFinal.toFixed(2)}[a]`);

const OUT = `${OUT_DIR}/${NAME}-demo.mp4`;
execFileSync(
  FFMPEG,
  [
    "-y", ...inputs,
    "-filter_complex", F.join(";"),
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264",
    ...(marks.final ? ["-crf", "18", "-preset", "veryfast"] : ["-crf", "23", "-preset", "ultrafast"]),
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    OUT,
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);
console.log(`\nFinal: ${OUT} (${durFinal.toFixed(1)}s)`);
