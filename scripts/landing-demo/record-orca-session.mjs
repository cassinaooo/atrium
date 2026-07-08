// Records the SCREEN-READER session (audio-only) for the landing page's
// USE YOUR IMAGINATION row — a REAL Orca session against the prod build.
//
// Choreography rule (owner): Orca announces as things happen, but never
// speaks OVER the narration. Two halves make that true:
//   • the APP no longer self-announces during audible playback (MiniPlayer's
//     live region only speaks silent states — see screen-reader-validation.md)
//   • the SESSION only moves focus while audio is paused, so Orca's focus
//     announcements land in silence.
//
// Flow: home → passage card (announced) → Enter (overlay lands focus on
// Listen: "Reading {title} dialog. Listen push button. Reading {title}") →
// wait for TRUE audio silence → Enter → "rendering" in the load silence →
// narration plays CLEAN for the whole gated window.
//
// Prereqs (once per boot): pulseaudio null sink "capture"; Xvfb :95;
// `dbus-launch` env in /tmp/landing-demo/orca-env.txt; orca running on that
// bus with sayAllOnLoad DISABLED (orca-retake.sh does this — the default
// preference reads the whole page in the background, over the narration).
// Recording: start `parec -d capture.monitor` OUTSIDE this script and
// stop it after SESSION_AUDIO_DONE prints (never record the browser close —
// teardown focus churn narrates itself).
//
// Run: node scripts/landing-demo/record-orca-session.mjs

import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { slate, BASE_URL } from "./lib.mjs";

const PASSAGE = `Call me Ishmael. Some years ago, never mind how long precisely, having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation.

Whenever I find myself growing grim about the mouth, whenever it is a damp, drizzly November in my soul, then I account it high time to get to sea as soon as I can.`;

await slate([{ title: "Moby-Dick", body_markdown: PASSAGE }]);

const DBUS = readFileSync("/tmp/landing-demo/orca-env.txt", "utf8")
  .split("\n").find((l) => l.startsWith("DBUS_SESSION_BUS_ADDRESS="))
  .slice("DBUS_SESSION_BUS_ADDRESS=".length);

const b = await chromium.launch({
  headless: false,
  env: { ...process.env, DISPLAY: ":95", DBUS_SESSION_BUS_ADDRESS: DBUS },
  ignoreDefaultArgs: ["--mute-audio"],
  args: [
    "--force-renderer-accessibility",
    "--window-position=0,0",
    "--window-size=500,900",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const ctx = await b.newContext({ viewport: { width: 420, height: 800 } });
await ctx.addInitScript(`localStorage.setItem("notif.explainer.home.seen", "1");`);
const p = await ctx.newPage();

await p.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
await p.waitForTimeout(3500);

// The card — Orca announces the labelled link.
const card = p.getByTestId("snippet-card-link").filter({ hasText: "Moby-Dick" }).first();
await card.focus();
await p.waitForTimeout(2500);
await card.press("Enter"); // overlay opens → "Reading {title} dialog. Listen, button."
// (Since the gap-1 fix, the overlay lands focus straight on the Listen button —
// the whole handoff is that single short utterance, no run-on, no repeat.)
// DETERMINISTIC handoff (fixed waits raced the queue twice): wait until
// Orca's dispatch log goes quiet — no new SPEECH OUTPUT for `quietMs` — then
// allow grace for the LAST dispatched utterance to finish speaking.
const ORCA_LOG = "/tmp/landing-demo/orca-debug.log";
// Count what actually gets SPOKEN, not just decided: 'SPEECH OUTPUT' is Orca's
// dispatch decision; 'SPEECH DISPATCHER: Speaking' is the utterance actually
// sent to espeak. Counting only SPEECH OUTPUT once passed a take whose
// narration was covered in chatter (Orca's SayAll-on-load walk) that never
// appears as SPEECH OUTPUT.
const speechCount = () =>
  (readFileSync(ORCA_LOG, "utf8").match(/SPEECH OUTPUT|SPEECH DISPATCHER: Speaking/g) ?? []).length;
async function orcaQuiet(quietMs = 2500) {
  let last = speechCount();
  let quietSince = Date.now();
  for (;;) {
    await p.waitForTimeout(400);
    const n = speechCount();
    if (n !== last) { last = n; quietSince = Date.now(); }
    else if (Date.now() - quietSince >= quietMs) break;
  }
}
// Dispatch-quiet is NOT speech-quiet: espeak drains the page-load batch at
// real-time speaking pace, up to ~12s AFTER the dispatches (and its progress
// marks don't reliably log) — a fixed grace raced this twice. The ground
// truth is the AUDIO: "capture" is a null sink, so digital silence is exact
// zeros on its monitor. Wait until the monitor is silent for `requiredMs`.
function monitorSilence(requiredMs = 2500, timeoutMs = 45000) {
  return new Promise((resolve) => {
    const rec = spawn("parec", [
      "-d", "capture.monitor", "--raw", "--format=s16le", "--rate=16000", "--channels=1",
    ]);
    const t0 = Date.now();
    let silentSince = Date.now();
    let done = false;
    const finish = (ok) => { if (!done) { done = true; rec.kill(); resolve(ok); } };
    rec.stdout.on("data", (buf) => {
      let loud = false;
      for (let i = 0; i < buf.length - 1; i += 2) {
        const v = buf.readInt16LE(i);
        if (v > 600 || v < -600) { loud = true; break; } // ≈ −35 dBFS
      }
      if (loud) silentSince = Date.now();
      else if (Date.now() - silentSince >= requiredMs) finish(true);
      if (Date.now() - t0 > timeoutMs) finish(false);
    });
    rec.on("error", () => finish(false));
  });
}
await orcaQuiet();          // the announcement queue stopped growing…
await monitorSilence();     // …and espeak actually finished SPEAKING it

// Listen — ALREADY focused by the overlay (gap-1 fix), so there is nothing to
// move: wait for the (now short) announcement to finish speaking, then Enter,
// exactly like a real SR user.
const play = p.getByTestId("snippet-play");
await play.waitFor();
await orcaQuiet();
await monitorSilence(); // the handoff announcement finished, in ACTUAL audio
await play.press("Enter");
// The universal screen-reader "shush": Ctrl flushes the speech queue. Real
// SR users hit it the moment audio starts — without it, the queue's tail
// (button/status announcements dispatched around the click) keeps SPEAKING
// over the narration seconds later.
await p.waitForTimeout(350);
await p.keyboard.press("Control");
// NB: do NOT blur here — moving focus to the body made Orca wander into
// structural announcements ("leaving menu", "main content") OVER the
// narration. The focused button re-announcing its Play→Pause label once is
// correct screen-reader behavior and reads as intentional.

// NARRATION GATE: the app's audio must actually be PLAYING (a take once went
// rendering→paused with no narration and still passed the speech gates).
try {
  await p.waitForFunction(() => {
    const a = document.querySelector("audio");
    return a && !a.paused && a.currentTime > 0.2;
  }, null, { timeout: 15000 });
} catch {
  console.log("TAKE_DIRTY");
  await b.close();
  process.exit(1);
}

// CLEANLINESS GATE (ground truth, not transcription): give the label
// re-announcement 3s, snapshot Orca's dispatch log, then require ZERO new
// speech for the whole narration window. Orca's mid-playback churn ("user
// menu…") appears in SOME takes only — dirty takes self-reject and the
// runner retries.
await p.waitForTimeout(3000);
const clickMark = speechCount();
await p.waitForTimeout(13000);
const dirty = speechCount() !== clickMark;
if (dirty) {
  console.log("TAKE_DIRTY");
  await b.close();
  process.exit(1);
}

console.log("SESSION_AUDIO_DONE");
await new Promise((r) => setTimeout(r, 800));
await b.close();
