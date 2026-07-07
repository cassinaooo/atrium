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
await card.press("Enter"); // overlay opens → "Reading: The cliffs of insanity"
await p.waitForTimeout(4000);

// Listen — announced, then activated. Narration must run CLEAN from here.
const play = p.getByTestId("snippet-play");
await play.waitFor();
await play.focus();
await p.waitForTimeout(2200);
await play.click();
await p.waitForTimeout(8000); // the scene plays uninterrupted

// Pause — same focused button (Listen ⇄ Pause), no focus move → the ONLY
// speech is the app's new "paused" announcement, in silence.
await play.click();
await p.waitForTimeout(2500);

// Next — focus moves while PAUSED, Orca announces the button in silence.
// Activating it advances a paragraph AND resumes playback (reducer behavior),
// so the narration carries straight through to the punchline, clean.
const next = p.getByLabel("Next").last();
await next.focus();
await p.waitForTimeout(2200);
await next.click();
await p.waitForTimeout(16000); // "Inconceivable!" → Inigo's line, uninterrupted

console.log("SESSION_AUDIO_DONE");
await new Promise((r) => setTimeout(r, 800));
await b.close();
