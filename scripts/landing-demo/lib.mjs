// Shared capture machinery for the landing-page demos, extracted from the
// proven record-patio11.mjs (which predates this lib and stays self-contained).
//
// What it owns: the deterministic slate (wipe + seed), the Xvfb + ffmpeg
// x11grab high-res capture (Playwright's own recorder caps at CSS-px
// resolution), magenta geometry calibration, red-flash time calibration,
// touch ripples, caption pills, eased scrolling and the marks ledger every
// producer consumes. See docs/landing-page-deploy.md for the pipeline map.

import { chromium } from "playwright";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { execSync, execFileSync, spawn } from "node:child_process";

export const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
export const OUT_DIR = process.env.OUT_DIR ?? "/tmp/landing-demo";
export const FFMPEG =
  process.env.FFMPEG ??
  execSync("ls -d ~/tools/ffmpeg-*-static/ffmpeg", { shell: "/bin/bash" }).toString().trim();
export const FINAL = !!process.env.FINAL;
export const SCALE = Number(process.env.SCALE ?? (FINAL ? 3 : 1));
const FPS = 30;

/* ------------------- deterministic slate: wipe + seed ------------------- */
// Wipes the test user's passages and seeds the given snippets (in order).
export async function slate(seeds) {
  execSync(
    `supabase db query "DELETE FROM snippets USING users WHERE snippets.user_id = users.id AND users.google_id = 'test-user'" --local`,
    { stdio: "ignore" },
  );
  const ids = [];
  for (const seed of seeds) {
    const res = await fetch(`${BASE_URL}/app/api/snippets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(seed),
    });
    if (!res.ok) throw new Error(`seed failed: ${res.status}`);
    ids.push((await res.json()).snippet.id);
  }
  return ids;
}

/* -------------------- capture session (Xvfb + x11grab) -------------------- */
// Returns { browser, context, page, marks, mark, tap, glide, caption, fadeOut,
// pause, finish }. `finish(name)` stops the grab, closes the browser and
// writes marks-<name>.json; the raw take lands at raw-grab-<name>.mkv.
// `opts.prepare(page)` runs BEFORE the screen grab starts — use it for
// warm-up navigation that must never appear on camera (e.g. the offline
// demo's service-worker install + reload once showed as a home-screen reset).
export async function startCapture(name, opts = {}) {
  mkdirSync(OUT_DIR, { recursive: true });
  const DISP = process.env.GRAB_DISPLAY ?? `:${90 + SCALE}`;
  const VIEWPORT = { width: 393, height: 852 }; // typical iPhone, CSS px
  const WIN = { width: 500, height: 1000 };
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
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });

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

  if (opts.prepare) await opts.prepare(page);

  // Geometry calibration: magenta page → single grab frame → find the rect.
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
  if (rect.maxX < 0) throw new Error("magenta calibration rect not found");
  const grab = {
    x: rect.minX,
    y: rect.minY,
    w: (rect.maxX - rect.minX + 1) & ~1,
    h: (rect.maxY - rect.minY + 1) & ~1,
  };

  // Orphan sweep: a crashed run's grabber keeps writing and interleaves takes.
  try {
    const orphans = execSync(`pgrep -f "x11grab.*${DISP}" || true`, { shell: "/bin/bash" })
      .toString().trim().split("\n").filter(Boolean);
    for (const pid of orphans) process.kill(Number(pid), "SIGKILL");
    if (orphans.length) await new Promise((r) => setTimeout(r, 400));
  } catch { /* no orphans */ }

  const RAW = `${OUT_DIR}/raw-grab-${name}.mkv`;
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
  process.on("exit", () => { try { grabber.kill("SIGKILL"); } catch { /* gone */ } });
  await new Promise((r) => setTimeout(r, 600));

  // Time calibration: red flash the producer locates in the frames.
  const t0 = Date.now();
  const marks = { taps: [], fps: FPS, final: FINAL };
  const mark = (n) => (marks[n] = Date.now() - t0);
  await page.goto("data:text/html,<body style='background:%23f00'></body>");
  mark("flashStart");
  await pause(600);
  mark("flashEnd");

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

  async function tap(locator) {
    await locator.scrollIntoViewIfNeeded();
    marks.taps.push(Date.now() - t0);
    await locator.tap();
  }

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

  // Hook the (single, global) audio element; call BEFORE the tap that starts
  // playback, then `captureAudioStart()` right after it.
  async function armAudioHook() {
    await page.evaluate(() => {
      const a = document.querySelector("audio");
      window.__audioAt = 0;
      if (a)
        a.addEventListener("playing", () => (window.__audioAt ||= Date.now()), { once: true });
    });
  }
  async function captureAudioStart() {
    await page.waitForFunction(() => window.__audioAt > 0, null, { timeout: 60000 });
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
  }

  async function finish() {
    mark("end");
    grabber.kill("SIGINT");
    await new Promise((r) => grabber.on("exit", r));
    await browser.close();
    xvfb?.kill();
    marks.videoPath = RAW;
    writeFileSync(`${OUT_DIR}/marks-${name}.json`, JSON.stringify(marks, null, 2));
    console.log(`Raw take: ${RAW}`);
    console.log(`Marks:    ${OUT_DIR}/marks-${name}.json`);
  }

  return { browser, context, page, marks, mark, pause, caption, glide, tap, fadeOut, armAudioHook, captureAudioStart, finish };
}
