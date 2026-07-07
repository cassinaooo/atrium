// Produces the final patio11 demo mp4 from the raw take + marks.json.
//
// 1. Locates the red calibration flash in the decoded frames, so every mark
//    becomes an exact video timestamp; trims the flash off.
// 2. Accelerates everything BEFORE the Atrium app-switch 2× (owner's call:
//    the pre-app half is context, not product).
// 3. Builds the audio bed and muxes:
//      · the passage's REAL TTS audio (same content-addressed cache the take
//        played), placed at the recorded audio-start, fade in/out
//      · a soft synthesized tick at every tap
//      · optional ambient music (MUSIC=path, offset MUSIC_FROM, default 2:00),
//        low volume, fade in/out
// 4. Encodes h264/aac mp4 (+ keeps a webm-free pipeline: everything ffmpeg).
//
// Env: FFMPEG (default ~/tools/ffmpeg-*-static/ffmpeg), BASE_URL, OUT_DIR,
//      MUSIC (mp3 path; skipped if absent), MUSIC_FROM (secs, default 120).
// Run: node scripts/landing-demo/produce-patio11.mjs

import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const MUSIC = process.env.MUSIC ?? `${OUT_DIR}/music.mp3`;
const MUSIC_FROM = Number(process.env.MUSIC_FROM ?? 120); // 2:00
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" })
    .toString()
    .trim();
const FFPROBE = FFMPEG.replace(/ffmpeg$/, "ffprobe");

const marks = JSON.parse(readFileSync(`${OUT_DIR}/marks.json`, "utf8"));
const RAW = marks.videoPath;

/* ---------------- 1 · calibrate marks against the video ---------------- */
// Scan the first 3s for the pure-red flash (signalstats: red ⇒ VAVG ≫ 128,
// UAVG ≪ 128). contentStart = first non-red frame after the flash.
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

// mark (script ms) → raw-video seconds. flashEnd ≙ contentStartV.
const v = (ms) => contentStartV + (ms - marks.flashEnd) / 1000;
// raw-video seconds → FINAL seconds (pre-switch plays at 2×).
const S = v(marks.appSwitch);
const fin = (rawSec) =>
  rawSec <= S ? (rawSec - contentStartV) / 2 : (S - contentStartV) / 2 + (rawSec - S);

const durRaw = Number(
  execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", RAW]).toString(),
);
const durFinal = fin(durRaw);
const ttsAt = fin(v(marks.audioStart));
const endCardAt = fin(v(marks.endCard));
const tapsAt = marks.taps.map((ms) => fin(v(ms))).filter((t) => t > 0);
console.log(
  `calibrated: content@${contentStartV.toFixed(2)}s switch@${S.toFixed(2)}s ` +
  `final=${durFinal.toFixed(1)}s tts@${ttsAt.toFixed(2)}s taps=${tapsAt.length}`,
);

/* --------------------- 2 · fetch the passage's real TTS ------------------- */
const snippetId = marks.snippetUrl.match(/snippets\/([^/?]+)/)[1];
const ttsWav = `${OUT_DIR}/tts.wav`;
{
  const segs = [];
  const seg0 = marks.startSeg ?? 0; // playback began at the tapped paragraph
  for (let seg = seg0; seg <= seg0 + 2; seg++) { // 0-based paragraph clips
    const r = await fetch(`${BASE_URL}/app/api/snippets/${snippetId}/tts?seg=${seg}&buffered=1`);
    if (!r.ok) break;
    const f = `${OUT_DIR}/tts-seg${seg}.m4a`;
    writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    segs.push(f);
  }
  if (!segs.length) throw new Error("no TTS segments fetched");
  const inputs = segs.flatMap((f) => ["-i", f]);
  // Trim any intra-clip offset the take started at (sentence-tap seeks land on
  // the estimate, usually ~0 for a paragraph start).
  const offset = marks.audioOffset > 0.05 ? `,atrim=start=${marks.audioOffset.toFixed(3)},asetpts=PTS-STARTPTS` : "";
  const graph =
    segs.map((_, i) => `[${i}:a]`).join("") + `concat=n=${segs.length}:v=0:a=1${offset}[a]`;
  execFileSync(FFMPEG, ["-y", ...inputs, "-filter_complex", graph, "-map", "[a]", ttsWav], { stdio: "ignore" });
}

/* --------------------------- 3 · the tap tick ----------------------------- */
// Preferred: the SAMPLED tap committed at assets/tap.wav (owner-sourced, cut
// from a no-copyright SFX video @0:08 and pre-normalized to −19.2 dB peak —
// 30% under the v5 level). Fallback: a synthesized band-limited noise click.
const sampledTap = new URL("./assets/tap.wav", import.meta.url).pathname;
const tick = existsSync(sampledTap) ? sampledTap : `${OUT_DIR}/tick.wav`;
if (tick !== sampledTap)
  execFileSync(FFMPEG, [
    "-y", "-f", "lavfi",
    "-i", "anoisesrc=r=44100:d=0.05:color=pink:seed=7:amplitude=0.8",
    "-af", "highpass=f=1500,lowpass=f=7000,afade=t=out:st=0.004:d=0.045,volume=0.56",
    tick,
  ], { stdio: "ignore" });

/* ----------------------------- 4 · the filtergraph ------------------------ */
// Present AND actually decodable audio (a botched download once left an HTML
// error page saved as music.mp3 — probe, don't trust the extension).
const hasMusic =
  existsSync(MUSIC) &&
  (() => {
    try {
      return (
        Number(
          execFileSync(FFPROBE, ["-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", MUSIC]).toString(),
        ) > 0
      );
    } catch {
      return false;
    }
  })();
if (!hasMusic) console.log(`NOTE: no usable music at ${MUSIC} — mixing without the ambience bed`);

const inputs = ["-i", RAW, "-i", ttsWav, ...(hasMusic ? ["-ss", String(MUSIC_FROM), "-t", String(durFinal + 1), "-i", MUSIC] : [])];
const tickBase = hasMusic ? 3 : 2;
for (let i = 0; i < tapsAt.length; i++) inputs.push("-i", tick);

const F = [];
// video: [content→switch]×2 + [switch→end], normalized to 25fps
F.push(`[0:v]trim=start=${contentStartV}:end=${S},setpts=(PTS-STARTPTS)/2[va]`);
F.push(`[0:v]trim=start=${S},setpts=PTS-STARTPTS[vb]`);
F.push(`[va][vb]concat=n=2:v=1,fps=${marks.fps ?? 30},format=yuv420p[v]`);
// tts: fade in 0.3s, fade out into the end card, placed at ttsAt
const ttsFadeOut = Math.max(0, endCardAt - ttsAt - 0.2);
F.push(
  `[1:a]afade=t=in:d=0.3,afade=t=out:st=${ttsFadeOut.toFixed(2)}:d=1.8,` +
  `adelay=${Math.round(ttsAt * 1000)}|${Math.round(ttsAt * 1000)},apad[tts]`,
);
// music: ambience until the narration, then ZERO under the TTS, swelling back
// in as the TTS fades out — carrying the "Listen" title drop (owner's cut).
if (hasMusic) {
  const T1 = Math.max(0, ttsAt - 0.15); // fade to zero here (0.8 s ramp)
  const T2 = endCardAt - 1.8; // return as the TTS fade-out begins (1.5 s ramp)
  const env =
    `if(lt(t,${T1.toFixed(2)}),1,` +
    `if(lt(t,${(T1 + 0.8).toFixed(2)}),1-(t-${T1.toFixed(2)})/0.8,` +
    `if(lt(t,${T2.toFixed(2)}),0,` +
    `if(lt(t,${(T2 + 1.5).toFixed(2)}),(t-${T2.toFixed(2)})/1.5,1))))`;
  F.push(
    `[2:a]lowpass=f=3200,volume='0.045*${env}':eval=frame,` +
    `afade=t=in:d=2,afade=t=out:st=${(durFinal - 2).toFixed(2)}:d=2,apad[mus]`,
  );
}
// taps
const tapPads = tapsAt.map((t, i) => {
  const d = Math.round(t * 1000);
  F.push(`[${tickBase + i}:a]adelay=${d}|${d},apad[tp${i}]`);
  return `[tp${i}]`;
});
const mixIns = ["[tts]", ...(hasMusic ? ["[mus]"] : []), ...tapPads];
F.push(`${mixIns.join("")}amix=inputs=${mixIns.length}:normalize=0,atrim=end=${durFinal.toFixed(2)}[a]`);

const OUT = `${OUT_DIR}/patio11-demo.mp4`;
if (process.env.DEBUG) console.log("filtergraph:\n" + F.join(";\n"));
execFileSync(
  FFMPEG,
  [
    "-y", ...inputs,
    "-filter_complex", F.join(";"),
    "-map", "[v]", "-map", "[a]",
    // Iteration cuts encode fast & rough; FINAL renders the shippable artifact.
    "-c:v", "libx264",
    ...(marks.final ? ["-crf", "18", "-preset", "veryfast"] : ["-crf", "23", "-preset", "ultrafast"]),
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    OUT,
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);
console.log(`\nFinal: ${OUT} (${durFinal.toFixed(1)}s)`);
