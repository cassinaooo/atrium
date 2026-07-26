// Sentence-transition scroll harness — MEASURE.
//
//   node scripts/scroll-perf/measure-scroll.mjs --mode tap   --out /tmp/sp-tap
//   node scripts/scroll-perf/measure-scroll.mjs --mode auto  --out /tmp/sp-auto
//
// Drives ONE real reading-view sentence transition and captures every painted frame
// (CDP Page.startScreencast). Two glyphs are located per frame PURELY by pixel math
// (no screenshot is ever shown to a model):
//   • a GREEN marker on a tracked sentence → its top-edge Y each frame = the scroll.
//   • a RED flash bar shown the instant the transition is TRIGGERED → marks t0.
// Everything is timestamped on the screencast's own clock (metadata.timestamp), so
// trigger→first-movement latency, transition duration and frame stutter are all read
// off the frames themselves. See README.md.

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import pg from "pg";
import sharp from "sharp";
import {
  REPO_ROOT, PASSAGE_TITLE, envFromLocal, harnessMarkdown,
  findMarkerTopY, hasFlash, analyzeMotion,
} from "./lib.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? true : arr[i + 1]]);
    return acc;
  }, [])
);
const MODE = args.mode || "tap";
const OUT = args.out || `/tmp/sp-${MODE}`;
const PORT = args.port || process.env.PORT || "34326";
const BASE = `http://localhost:${PORT}/app`;
const HEADLESS = args.headed ? false : true;
// CPU throttle (CDP): 1 = none, 4–6 ≈ a mid-range phone vs this VM. The optimization
// pass targeted battery, so its cost shows up under throttle the way it does on a real
// device — where the user actually felt the sluggishness.
const CPU = Number(args.cpu || 1);

const AUDIO_20S = fs.readFileSync(path.join(REPO_ROOT, "tests/integration/ui/fixtures/silence-20s.m4a"));

async function seedPassage() {
  const client = new pg.Client({ connectionString: envFromLocal("DATABASE_URL") });
  await client.connect();
  const { rows: u } = await client.query("select id from users where google_id='test-user'");
  if (!u.length) {
    await client.query("insert into users (google_id,email,name) values ('test-user','test@test.com','Test') on conflict do nothing");
  }
  const uid = (await client.query("select id from users where google_id='test-user'")).rows[0].id;
  await client.query("delete from snippets where user_id=$1 and title=$2", [uid, PASSAGE_TITLE]);
  const md = harnessMarkdown(44);
  const { rows } = await client.query(
    `insert into snippets (user_id, title, body_markdown, position, collection_position)
     values ($1,$2,$3, 1, 1) returning id`,
    [uid, PASSAGE_TITLE, md]
  );
  await client.end();
  return rows[0].id;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const framesDir = path.join(OUT, "frames");
  fs.mkdirSync(framesDir);

  const snippetId = await seedPassage();
  console.error(`[seed] snippet ${snippetId}`);

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    viewport: { width: 884, height: 1104 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  // Stub every TTS request with the 20s silence fixture — never hit Vertex, and give
  // a stable known duration so the per-sentence estimate advances deterministically.
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.480" }, body: AUDIO_20S });
  });

  await page.goto(`${BASE}/passages/${snippetId}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="seg-0"] [data-sentence]', { timeout: 20000 });
  // Let hydration + sentence-wrapping settle.
  await sleep(800);

  // Choose a tracked (marker) sentence and, in tap mode, a trigger sentence — both at
  // runtime so we adapt to the rendered layout: the trigger sentence must have scroll
  // headroom above AND below (so anchoring it to the top is a real scroll), and the
  // marker sentence must remain on-screen through that scroll.
  const plan = await page.evaluate((MODE) => {
    // A long paragraph is split into several playback SEGMENTS (clips), each with its
    // own [data-testid="seg-N"] + [data-sentence] spans. Build a GLOBAL flat list of
    // {seg,index,top} across all segments so we can pick a trigger + marker by position.
    const segEls = [...document.querySelectorAll('[data-testid]')].filter((e) => /^seg-\d+$/.test(e.dataset.testid));
    const scroller = (() => { let el = segEls[0]?.parentElement; while (el) { const oy = getComputedStyle(el).overflowY; if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) return el; el = el.parentElement; } return null; })();
    const vh = scroller ? scroller.clientHeight : window.innerHeight;
    const maxScroll = scroller ? scroller.scrollHeight - scroller.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
    const sTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const sScroll = () => scroller ? scroller.scrollTop : window.scrollY;
    const topOf = (el) => el.getBoundingClientRect().top - sTop + sScroll();
    const flat = [];
    for (const segEl of segEls) {
      const seg = Number(segEl.dataset.testid.slice(4));
      const seen = new Set();
      for (const s of segEl.querySelectorAll("[data-sentence]")) {
        const index = Number(s.dataset.sentence);
        if (seen.has(index)) continue; seen.add(index);
        flat.push({ seg, index, top: Math.round(topOf(s)) });
      }
    }
    flat.sort((a, b) => a.top - b.top);
    const anchor = 70; // approx masthead clearance
    // Keep the scroll UNDER one viewport so the marker stays continuously visible before
    // AND after (a real per-sentence follow scrolls a modest amount anyway).
    // trigger: a sentence ~0.55–0.68*vh down → anchoring it to the top scrolls <1 vh.
    let trigger = flat.find((f) => f.top >= vh * 0.5 && f.top <= vh * 0.68) || flat.find((f) => f.top >= vh * 0.4);
    let marker = null;
    if (MODE === "auto") {
      // Autonomous: the marker IS the sentence we watch become active — it must be
      // reachable soon (early in playback) yet sit far enough below the top anchor that
      // becoming active forces a real follow-scroll. First sentence ~0.3–0.6*vh down.
      marker = flat.find((f) => f.top >= vh * 0.3 && f.top <= vh * 0.6) || trigger;
    } else if (trigger) {
      // Tap: marker = the LAST sentence still visible before the scroll (top < vh) that
      // sits below the trigger — after the ~0.55*vh scroll it lands mid-screen, visible.
      const scrollTo = Math.max(0, Math.min(maxScroll, trigger.top - anchor));
      for (const f of flat) {
        if (f.top <= trigger.top + 20) continue;
        if (f.top < vh - 30 && (f.top - scrollTo) > anchor + 20) marker = f;
      }
    }
    return { trigger, marker, vh, maxScroll, count: flat.length, sample: flat.slice(0, 30).map((f) => `${f.seg}.${f.index}@${f.top}`) };
  }, MODE);
  console.error(`[plan] trigger=${JSON.stringify(plan.trigger)} marker=${JSON.stringify(plan.marker)} maxScroll=${plan.maxScroll} vh=${plan.vh} count=${plan.count}`);
  console.error(`[sample] ${plan.sample.join(" ")}`);
  if (!plan.marker || !plan.trigger) throw new Error("could not pick trigger/marker — passage geometry?");

  // Inject the glyphs: green background on the marker sentence, a hidden red flash bar
  // in the top-left corner (shown at trigger). Plus an in-page rAF recorder + a flag
  // that flips the red bar on when the transition fires, so t0 is visible in pixels.
  await page.evaluate(({ marker }) => {
    const style = document.createElement("style");
    style.textContent = `
      [data-testid="seg-${marker.seg}"] [data-sentence="${marker.index}"] { background:#00e000 !important; color:#00e000 !important; }
      #sp-flash { position:fixed; top:0; left:0; width:80px; height:48px; background:#ff0000; z-index:99999; display:none; pointer-events:none; }
    `;
    document.head.appendChild(style);
    const flash = document.createElement("div");
    flash.id = "sp-flash";
    document.body.appendChild(flash);
    window.__spFlash = () => { flash.style.display = "block"; window.__spFlashed = true; };

    // rAF recorder: per-frame scrollTop + active (seg,index) (secondary cross-check).
    const segEl = document.querySelector('[data-testid="seg-' + marker.seg + '"]');
    let scr = segEl?.parentElement;
    while (scr) { const oy = getComputedStyle(scr).overflowY; if ((oy === "auto" || oy === "scroll") && scr.scrollHeight > scr.clientHeight) break; scr = scr.parentElement; }
    const getScroll = () => scr ? scr.scrollTop : window.scrollY;
    window.__spRec = [];
    const tick = () => {
      const a = document.querySelector('[data-testid^="seg-"] [data-active-sentence="true"]');
      const segId = a ? Number(a.closest('[data-testid^="seg-"]').dataset.testid.slice(4)) : null;
      window.__spRec.push({ t: performance.now(), scrollTop: getScroll(), seg: segId, activeIdx: a ? Number(a.dataset.sentence) : null });
      window.__spRAF = requestAnimationFrame(tick);
    };
    window.__spRAF = requestAnimationFrame(tick);
  }, { marker: plan.marker });

  // Start the screencast BEFORE the trigger.
  const cdp = await context.newCDPSession(page);
  if (CPU > 1) { await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU }); console.error(`[cpu] throttling ${CPU}x`); }
  const frames = [];
  let frameSeq = 0;
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const seq = frameSeq++;
    const file = path.join(framesDir, `f${String(seq).padStart(4, "0")}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ seq, t: metadata.timestamp * 1000, file });
    try { await cdp.send("Page.screencastFrameAck", { sessionId }); } catch {}
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await sleep(300); // a few resting frames before the trigger

  // ── Trigger the transition ──────────────────────────────────────────────────
  if (MODE === "tap") {
    // Show the red flash the instant the real tap's pointerdown lands, then let the
    // override drive the follow-scroll. We tap the TRIGGER sentence (well above the
    // marker) so the page scrolls it up to the anchor and the marker rides along.
    await page.evaluate(() => {
      const once = () => { window.__spFlash(); document.removeEventListener("pointerdown", once, true); };
      document.addEventListener("pointerdown", once, true);
    });
    const target = page.locator(`[data-testid="seg-${plan.trigger.seg}"] [data-sentence="${plan.trigger.index}"]`).first();
    await target.click({ delay: 30 });
    await sleep(1800);
  } else {
    // Autonomous: start playback, wait past the USER_IDLE follow-scroll suspension,
    // then arm a flash for the moment the active sentence advances to our target — that
    // is the real listening "sentence swap" the follow-scroll reacts to.
    await page.getByTestId("snippet-play").click({ delay: 30 });
    // wait for playback to actually start
    await page.waitForFunction(() => { const a = document.querySelector("audio"); return a && !a.paused && a.currentTime > 0; }, null, { timeout: 20000 });
    await sleep(2200); // clear USER_IDLE_MS (2000ms) so the follow re-engages
    await page.evaluate((target) => {
      const check = () => {
        const a = document.querySelector('[data-testid^="seg-"] [data-active-sentence="true"]');
        const segId = a ? Number(a.closest('[data-testid^="seg-"]').dataset.testid.slice(4)) : null;
        const idx = a ? Number(a.dataset.sentence) : null;
        // fire the instant the highlight ARRIVES on the marker sentence — that swap is
        // exactly what the follow-scroll reacts to (the "scroll-to" under test).
        if (segId === target.seg && idx === target.index) { window.__spFlash(); return; }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, plan.marker);
    // Wait for the highlight to reach the marker (playback advances in real time), then
    // capture ~1.6s more so the follow-scroll finds the target and settles.
    await page.waitForFunction(() => window.__spFlashed === true, null, { timeout: 30000 });
    await sleep(1600);
  }

  await cdp.send("Page.stopScreencast").catch(() => {});
  const rec = await page.evaluate(() => { cancelAnimationFrame(window.__spRAF); return window.__spRec; });
  await browser.close();

  // ── Decode frames → glyph positions (pure pixel math) ───────────────────────
  const samples = [];
  let redFirstT = null;
  for (const fr of frames) {
    const { data, info } = await sharp(fr.file).raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    const greenY = findMarkerTopY(data, width, height, channels);
    const red = hasFlash(data, width, height, channels);
    if (red && redFirstT == null) redFirstT = fr.t;
    samples.push({ seq: fr.seq, t: fr.t, y: greenY, red });
  }

  if (redFirstT == null) throw new Error("red flash never detected in frames — trigger not captured");
  const t0 = redFirstT;
  const rel = samples.map((s) => ({ ...s, t: s.t - t0 }));
  const metrics = analyzeMotion(samples.map((s) => ({ t: s.t, y: s.y })), t0);

  const result = {
    mode: MODE,
    snippetId,
    plan,
    t0_ms: t0,
    nFrames: frames.length,
    captureSpanMs: frames.length ? Math.round(frames.at(-1).t - frames[0].t) : 0,
    metrics,
  };
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(OUT, "samples.json"), JSON.stringify(rel, null, 2));
  fs.writeFileSync(path.join(OUT, "rec.json"), JSON.stringify(rec, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
