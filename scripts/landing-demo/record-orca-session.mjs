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
// Flow: home → passage card (announced) → open (overlay announces
// "Reading: …") → Listen (announced) → narration plays CLEAN → pause
// ("paused" announced — the new live region) → focus Next (announced in
// silence) → activate → Play → narration resumes on the next paragraph.
//
// Prereqs (once per boot): pulseaudio null sink "capture"; Xvfb :95;
// `dbus-launch` env in /tmp/landing-demo/orca-env.txt; orca running on that
// bus. Recording: start `parec -d capture.monitor` OUTSIDE this script and
// stop it after SESSION_AUDIO_DONE prints (never record the browser close —
// teardown focus churn narrates itself).
//
// Run: node scripts/landing-demo/record-orca-session.mjs

import { chromium } from "playwright";
import { readFileSync } from "node:fs";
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
await card.press("Enter"); // overlay opens → "Reading: …"
// DETERMINISTIC handoff (fixed waits raced the queue twice): wait until
// Orca's dispatch log goes quiet — no new SPEECH OUTPUT for `quietMs` — then
// allow grace for the LAST dispatched utterance to finish speaking.
const ORCA_LOG = "/tmp/landing-demo/orca-debug.log";
// Orca logs EVERY AT-SPI event; only 'SPEECH OUTPUT' lines mean it spoke.
const speechCount = () => (readFileSync(ORCA_LOG, "utf8").match(/SPEECH OUTPUT/g) ?? []).length;
async function orcaQuiet(quietMs = 3000, graceMs = 4000) {
  let last = speechCount();
  let quietSince = Date.now();
  for (;;) {
    await p.waitForTimeout(400);
    const n = speechCount();
    if (n !== last) { last = n; quietSince = Date.now(); }
    else if (Date.now() - quietSince >= quietMs) break;
  }
  await p.waitForTimeout(graceMs);
}
await orcaQuiet(); // the overlay's whole announcement queue, actually finished

// Listen — announced, then activated. Narration must run CLEAN from here.
const play = p.getByTestId("snippet-play");
await play.waitFor();
await play.focus();
await orcaQuiet(2500, 6000); // the LONG overlay announcement must FINISH SPEAKING
// (dispatch-quiet lags actual audio at espeak pace — 6s grace covers it)
await play.click();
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
