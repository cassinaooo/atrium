// Records the landing-page patio11 demo (showcase 3.1) — raw take + timing marks.
//
// Flow: generic timeline mock → article opens (clearly long) → select all →
// copy → cut to Atrium → compose → dock Paste (rich HTML → markdown) → Save →
// reading view → Listen → sentences light up, the view follows → tagline card.
//
// CAPTURE: Playwright's recordVideo tops out at CSS-pixel resolution (the CDP
// screencast emits DIP-sized frames), which reads pixelated. So this records
// a HEADED Chromium on an Xvfb display at --force-device-scale-factor=3 and
// screen-grabs it with ffmpeg x11grab → true 3× iPhone (1178×2556 @30fps).
// Geometry is calibrated with a magenta page (find the page rect on the X
// screen); time is calibrated with a red flash (find it in the frames).
//
// Output: raw grab (mkv) + marks.json. Then run produce-patio11.mjs, which
// accelerates the pre-app half 2×, mixes audio (TTS + taps + music) and
// encodes the final mp4.
//
// Assumes the PROD server on :3000 with DISABLE_AUTH=true, the Supabase stack
// up, Xvfb installed, and a static ffmpeg (FFMPEG env or ~/tools/ffmpeg-*).
// Run: node scripts/landing-demo/record-patio11.mjs

import { chromium } from "playwright";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { execSync, execFileSync, spawn } from "node:child_process";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
// Display number is scale-specific so a stale Xvfb from another scale never
// truncates the grab (screen size is fixed at Xvfb start).
const DISPLAY = process.env.GRAB_DISPLAY ?? null; // resolved after SCALE below
// Iteration runs at 1× (fast to grab, fast to encode); FINAL=1 renders the
// crisp 3× artifact. Pixels are the cost: 3× is ~9× the encode work.
const FINAL = !!process.env.FINAL;
const SCALE = Number(process.env.SCALE ?? (FINAL ? 3 : 1));
const DISP = DISPLAY ?? `:${90 + SCALE}`;
const FPS = 30;
mkdirSync(OUT_DIR, { recursive: true });

/* ------------------- deterministic slate: wipe + seed ------------------- */
execSync(
  `supabase db query "DELETE FROM snippets USING users WHERE snippets.user_id = users.id AND users.google_id = 'test-user'" --local`,
  { stdio: "ignore" },
);
for (const seed of [
  {
    title: "Maker's schedule, manager's schedule",
    body_markdown:
      "One reason programmers dislike meetings so much is that they're on a different type of schedule from other people. Meetings cost them more.",
  },
  {
    title: "In praise of idleness",
    body_markdown:
      "A great deal of harm is being done in the modern world by belief in the virtuousness of work.",
  },
]) {
  const res = await fetch(`${BASE_URL}/app/api/snippets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(seed),
  });
  if (!res.ok) throw new Error(`seed failed: ${res.status}`);
}

/* --------------------------- X display + browser -------------------------- */

const VIEWPORT = { width: 393, height: 852 }; // typical iPhone, CSS px
const WIN = { width: 500, height: 1000 }; // browser window (DIP), roomier than the page
const SCREEN = { width: WIN.width * SCALE + 20, height: WIN.height * SCALE + 20 };

let xvfb = null;
if (!existsSync(`/tmp/.X${DISP.slice(1)}-lock`)) {
  xvfb = spawn("Xvfb", [DISP, "-screen", "0", `${SCREEN.width}x${SCREEN.height}x24`], {
    stdio: "ignore",
  });
  await new Promise((r) => setTimeout(r, 700));
}

const browser = await chromium.launch({
  headless: false,
  env: { ...process.env, DISPLAY: DISP },
  args: [
    `--force-device-scale-factor=${SCALE}`,
    "--window-position=0,0",
    `--window-size=${WIN.width},${WIN.height}`,
    "--hide-scrollbars",
  ],
});
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: SCALE,
  isMobile: true,
  hasTouch: true,
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], {
  origin: BASE_URL,
});

// Touch ripple on every pointerdown, so taps are visible in the recording.
await context.addInitScript(() => {
  addEventListener(
    "pointerdown",
    (e) => {
      const dot = document.createElement("div");
      dot.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;` +
        "width:44px;height:44px;border-radius:50%;background:rgba(40,40,40,.28);" +
        "border:2px solid rgba(255,255,255,.5);z-index:99999;pointer-events:none;" +
        "transition:transform .45s ease,opacity .45s ease;";
      document.body.appendChild(dot);
      requestAnimationFrame(() => {
        dot.style.transform = "scale(1.7)";
        dot.style.opacity = "0";
      });
      setTimeout(() => dot.remove(), 500);
    },
    { capture: true },
  );
});

const page = await context.newPage();
const pause = (ms) => page.waitForTimeout(ms);

/* --------------- geometry calibration: find the page on screen --------------- */
// Magenta page → single x11grab frame → locate the magenta rect.
await page.goto("data:text/html,<body style='background:%23f0f'></body>");
await pause(600);
const calibPng = `${OUT_DIR}/calib.png`;
execFileSync(FFMPEG, [
  "-y", "-f", "x11grab", "-video_size", `${SCREEN.width}x${SCREEN.height}`,
  "-i", `${DISP}.0`, "-frames:v", "1", "-update", "1", calibPng,
], { stdio: "ignore" });
const rect = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = "data:image/png;base64," + b64;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const magenta = (i) => d[i] > 200 && d[i + 1] < 60 && d[i + 2] > 200;
  let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
  for (let y = 0; y < c.height; y += 2)
    for (let px = 0; px < c.width; px += 2) {
      const i = (y * c.width + px) * 4;
      if (magenta(i)) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  return { minX, minY, maxX, maxY };
}, readFileSync(calibPng).toString("base64"));
if (rect.maxX < 0) throw new Error("magenta calibration rect not found on the X screen");
// x264 wants even dimensions.
const grab = {
  x: rect.minX,
  y: rect.minY,
  w: (rect.maxX - rect.minX + 1) & ~1,
  h: (rect.maxY - rect.minY + 1) & ~1,
};
console.log(`page rect on ${DISP}: ${grab.w}x${grab.h}+${grab.x},${grab.y}`);

/* ------------------------------ start the grab ---------------------------- */
// A crashed prior run can leave its grabber alive, still writing this file —
// interleaved output then reports absurd durations. Sweep orphans first.
try {
  const orphans = execSync(`pgrep -f "x11grab.*${DISP}" || true`, { shell: "/bin/bash" })
    .toString().trim().split("\n").filter(Boolean);
  for (const pid of orphans) process.kill(Number(pid), "SIGKILL");
  if (orphans.length) await new Promise((r) => setTimeout(r, 400));
} catch { /* no orphans */ }
const RAW = `${OUT_DIR}/raw-grab.mkv`;
const grabber = spawn(
  FFMPEG,
  [
    "-y", "-f", "x11grab", "-framerate", String(FPS), "-draw_mouse", "0",
    "-video_size", `${grab.w}x${grab.h}`, "-i", `${DISP}.0+${grab.x},${grab.y}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p",
    RAW,
  ],
  { stdio: "ignore" },
);
process.on("exit", () => { try { grabber.kill("SIGKILL"); } catch { /* already gone */ } });
await new Promise((r) => setTimeout(r, 600)); // grabber spin-up

/* --- timing marks (calibrated to the video via the red flash below) --- */
const t0 = Date.now();
const marks = { taps: [], fps: FPS };
const mark = (name) => (marks[name] = Date.now() - t0);

await page.goto("data:text/html,<body style='background:%23f00'></body>");
mark("flashStart");
await pause(600);
mark("flashEnd");

/* --- caption overlay: injected per page, recorded (so always in sync) --- */
async function caption(text) {
  await page.evaluate((text) => {
    let el = document.getElementById("__cap");
    if (!el) {
      el = document.createElement("div");
      el.id = "__cap";
      el.style.cssText =
        "position:fixed;left:50%;bottom:96px;transform:translateX(-50%) translateY(6px);" +
        "max-width:85%;background:rgba(22,19,16,.82);color:#fff;padding:11px 18px;" +
        "border-radius:14px;font:600 17px/1.35 -apple-system,'Segoe UI',sans-serif;" +
        "letter-spacing:.01em;text-align:center;z-index:99998;opacity:0;" +
        "transition:opacity .25s ease,transform .25s ease;pointer-events:none;";
      document.body.appendChild(el);
    }
    if (text) {
      el.textContent = text;
      el.style.opacity = "1";
      el.style.transform = "translateX(-50%) translateY(0)";
    } else {
      el.style.opacity = "0";
      el.style.transform = "translateX(-50%) translateY(6px)";
    }
  }, text);
}

// Eased (human-thumb) scroll by `dy` px over `ms`.
async function glide(dy, ms = 1200) {
  await page.evaluate(
    ([dy, ms]) =>
      new Promise((done) => {
        const y0 = scrollY;
        const t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
        (function step(now) {
          const t = Math.min(1, (now - t0) / ms);
          scrollTo(0, y0 + dy * ease(t));
          if (t < 1) requestAnimationFrame(step);
          else done();
        })(t0);
      }),
    [dy, ms],
  );
}

// Visible tap (ripple from the init script) + a tick in the audio mix.
async function tap(locator) {
  await locator.scrollIntoViewIfNeeded();
  marks.taps.push(Date.now() - t0);
  await locator.tap();
}

// Quick fade-to-dark transition before an app switch.
async function fadeOut() {
  await page.evaluate(
    () =>
      new Promise((done) => {
        const veil = document.createElement("div");
        veil.style.cssText =
          "position:fixed;inset:0;background:#141210;opacity:0;z-index:100000;" +
          "transition:opacity .28s ease;";
        document.body.appendChild(veil);
        requestAnimationFrame(() => (veil.style.opacity = "1"));
        setTimeout(done, 320);
      }),
  );
}

/* ---------------------------- 1 · the timeline ---------------------------- */
// Everything until `appSwitch` is played back at 2× by the producer, so the
// beats here are deliberately roomy (they'll read at half these durations).

await page.goto(`${BASE_URL}/app/__test__/landing-demo/timeline.html`, {
  waitUntil: "networkidle",
});
mark("content");
await pause(1200);

await caption("found something great :)");
await glide(430, 1100);
await pause(900);
await glide(330, 900);
await pause(1400); // reads the post

await tap(page.locator("#article-link"));
await page.waitForURL("**/article.html");
await pause(1800); // title + opening on screen

/* --------------------- 2 · the article — clearly long --------------------- */

await caption("but it's 12 minutes long :(");
await glide(900, 1400);
await pause(600);
await glide(1100, 1400);
await pause(600);
await glide(-2000, 900); // back to top — not now; listen instead
await caption(null);
await pause(700);

// Long-press a paragraph → selection menu.
await caption("copy it");
const firstPara = page.locator("#article p").first();
const box = await firstPara.boundingBox();
await page.mouse.move(box.x + 120, box.y + 12);
await page.mouse.down();
await pause(650);
await page.mouse.up();
await page.locator("#selmenu.show").waitFor();
await pause(800);

await tap(page.locator("#btn-selall")); // the whole essay lights up blue
await pause(1100);
await tap(page.locator("#btn-copy"));
await page.locator("#toast.show").waitFor();
await pause(1100);

/* ------------------------------ 3 · to Atrium ----------------------------- */

await caption(null);
await fadeOut();
mark("appSwitch"); // ← 2× section ends here
await page.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
// Don't linger on loading skeletons — wait for the seeded cards to render.
await page.getByText("In praise of idleness").waitFor({ timeout: 10000 });
await caption("open Atrium");
await pause(1600);

await tap(page.getByTestId("new-snippet-fab"));
await page.waitForURL("**/snippets/new");
await pause(1000);

// Tap into the body field (engages the editor and its dock), then Paste —
// the real clipboard.read() path (HTML → markdown).
await caption("paste");
await tap(page.getByTestId("snippet-body-input"));
await page.getByTestId("editor-dock").waitFor();
await pause(800);
await tap(page.getByTestId("dock-paste"));
// A cold headed browser occasionally drops the first clipboard.read() — one
// quiet retry keeps the take alive without a visible stutter.
const pasted = () =>
  page.waitForFunction(
    () => document.querySelector('[data-testid="snippet-body-input"]')?.value?.length > 500,
    null,
    { timeout: 5000 },
  );
await pasted().catch(async () => {
  await tap(page.getByTestId("dock-paste"));
  await pasted();
});
await pause(1500); // formatting lands clean — let it register

await tap(page.getByTestId("snippet-save"));
// Explicitly NOT /snippets/new — wait for the saved passage's own URL.
await page.waitForURL(/\/snippets\/(?!new)[^/?]+/, { timeout: 15000 });
marks.snippetUrl = page.url();
await pause(1800); // reading view settles

/* ------------------------------- 4 · Listen ------------------------------- */

// Start-anywhere beat (owner's call): no Listen press — scroll to the
// "Crime rates are a policy choice" heading and TAP it; playback starts there.
// Hook the (single, global) audio element first so the mix can place the real
// TTS at the exact moment sound started in the take.
await page.evaluate(() => {
  const a = document.querySelector("audio");
  window.__audioAt = 0;
  window.__audioEv = a ? [] : ["NO AUDIO ELEMENT"];
  if (a)
    for (const e of ["play", "playing", "waiting", "stalled", "error", "pause"])
      a.addEventListener(e, () => {
        window.__audioEv.push(`${e}@${Math.round(performance.now())}`);
        if (e === "playing") window.__audioAt ||= Date.now();
      });
});
const target = page
  .locator('[data-sentence]', { hasText: "Crime rates are a policy choice" })
  .first();
await target.waitFor({ timeout: 10000 });
// Ease the heading to mid-screen like a human thumb would (no robotic jump).
const dy = await target.evaluate((el) => el.getBoundingClientRect().top - innerHeight * 0.4);
await glide(dy, 1000);
await caption("start anywhere, just tap");
await pause(1300);
await tap(target);
// NOTE: waitForFunction's 2nd param is ARG; options ride 3rd.
await page
  .waitForFunction(() => window.__audioAt > 0, null, { timeout: 60000 })
  .catch(async (e) => {
    const diag = await page.evaluate(() => {
      const a = document.querySelector("audio");
      return {
        ev: window.__audioEv,
        a: a && { t: a.currentTime, paused: a.paused, ready: a.readyState, err: a.error?.message, src: a.currentSrc?.slice(0, 60) },
        url: location.href,
      };
    });
    console.error("LISTEN DIAG:", JSON.stringify(diag));
    throw e;
  });
marks.audioStart = (await page.evaluate(() => window.__audioAt)) - t0;
marks.startSeg = await page.evaluate(() => {
  const el =
    document.querySelector('[data-active-sentence="true"]') ??
    document.querySelector("[data-sentence]");
  const seg = el?.closest('[data-testid^="seg-"]')?.dataset.testid;
  return seg ? Number(seg.slice(4)) : 0;
});
marks.audioOffset = await page.evaluate(
  () => document.querySelector("audio")?.currentTime ?? 0,
);
await page
  .locator('[data-active-sentence="true"]')
  .first()
  .waitFor({ timeout: 60000 });
await caption(null);
await pause(2500);
await caption("follow along");
await pause(3500);
await caption(null);
await pause(7000); // narration walks the sentences; the view follows

/* ------------------------- 5 · closing tagline card ----------------------- */

mark("endCard");
await page.evaluate(() => {
  const card = document.createElement("div");
  card.style.cssText =
    "position:fixed;inset:0;background:#fdfaf7;z-index:100001;display:flex;" +
    "flex-direction:column;align-items:center;justify-content:center;gap:14px;" +
    "opacity:0;transition:opacity .7s ease;";
  card.innerHTML =
    "<div style=\"font:600 38px Georgia,'Source Serif 4',serif;color:#262219\">Atrium</div>" +
    "<div style=\"font:400 17px Georgia,'Source Serif 4',serif;color:#6b6255\">" +
    "<span style='color:#a75e0c'>Listen</span> to the things you meant to read.</div>";
  document.body.appendChild(card);
  requestAnimationFrame(() => (card.style.opacity = "1"));
});
await pause(3200);
mark("end");

/* --------------------------------- finish --------------------------------- */

grabber.kill("SIGINT");
await new Promise((r) => grabber.on("exit", r));
process.on("exit", () => { try { grabber.kill("SIGKILL"); } catch { /* gone */ } });
await browser.close();
xvfb?.kill();

marks.videoPath = RAW;
marks.final = FINAL;
writeFileSync(`${OUT_DIR}/marks.json`, JSON.stringify(marks, null, 2));
console.log(`\nRaw take: ${RAW}`);
console.log(`Marks:    ${OUT_DIR}/marks.json`);
console.log("Next:     node scripts/landing-demo/produce-patio11.mjs");
