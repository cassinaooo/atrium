// Long continuous-LISTEN profile: play a passage and record the reading view's scroll
// + active sentence EVERY animation frame for ~N seconds, spanning many consecutive
// sentence transitions — the real read+listen loop. For each transition (active
// sentence advances) we measure how long after the highlight change the follow-scroll
// starts to move and how long it takes to settle. The per-frame recorder is the SAME
// in-page signal cross-validated against the green-pixel tracker in measure-scroll.mjs.
//
//   node scripts/scroll-perf/measure-listen.mjs --port 34326 --cpu 6 --secs 18 --out /tmp/sp-listen
//
// No screencast here (we want a clean main-thread cost profile + many transitions); use
// measure-scroll.mjs for the pixel ground truth of a single transition.

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import pg from "pg";
import {
  REPO_ROOT, PASSAGE_TITLE, envFromLocal, harnessMarkdown, median, percentile, round,
} from "./lib.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => { if (x.startsWith("--")) a.push([x.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? true : arr[i + 1]]); return a; }, []));
const PORT = args.port || process.env.PORT || "34326";
const BASE = `http://localhost:${PORT}/app`;
const CPU = Number(args.cpu || 1);
const SECS = Number(args.secs || 18);
const OUT = args.out || "/tmp/sp-listen";
const AUDIO_20S = fs.readFileSync(path.join(REPO_ROOT, "tests/integration/ui/fixtures/silence-20s.m4a"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function seedPassage() {
  const client = new pg.Client({ connectionString: envFromLocal("DATABASE_URL") });
  await client.connect();
  await client.query("insert into users (google_id,email,name) values ('test-user','test@test.com','Test') on conflict do nothing");
  const uid = (await client.query("select id from users where google_id='test-user'")).rows[0].id;
  await client.query("delete from snippets where user_id=$1 and title=$2", [uid, PASSAGE_TITLE]);
  const { rows } = await client.query(
    `insert into snippets (user_id,title,body_markdown,position,collection_position) values ($1,$2,$3,1,1) returning id`,
    [uid, PASSAGE_TITLE, harnessMarkdown(44)]
  );
  await client.end();
  return rows[0].id;
}

// From the per-frame recorder, find each transition (active seg/index advances) and
// measure follow-scroll latency + settle relative to the highlight change.
function analyzeTransitions(rec) {
  const key = (r) => (r.seg == null ? null : `${r.seg}.${r.activeIdx}`);
  const out = [];
  let i = 0;
  while (i < rec.length) {
    // find a change point
    const prev = key(rec[i - 1] ?? {});
    const cur = key(rec[i]);
    if (i > 0 && cur != null && cur !== prev) {
      const t0 = rec[i].t;
      const scroll0 = rec[i].scrollTop;
      // window: until the next change or 1.2s
      let j = i;
      let firstMove = null, settleT = null, lastVal = scroll0, target = scroll0;
      const nextChangeT = (() => { for (let k = i + 1; k < rec.length; k++) if (key(rec[k]) !== cur) return rec[k].t; return Infinity; })();
      const end = Math.min(t0 + 1200, nextChangeT);
      for (j = i; j < rec.length && rec[j].t <= end; j++) {
        const d = rec[j].scrollTop - scroll0;
        if (firstMove == null && Math.abs(d) > 2) firstMove = rec[j].t;
        target = rec[j].scrollTop;
      }
      // settle: last frame in window >1.5px from final target
      for (let k = j - 1; k >= i; k--) { if (Math.abs(rec[k].scrollTop - target) > 1.5) { settleT = rec[Math.min(k + 1, j - 1)].t; break; } }
      const travel = Math.abs(target - scroll0);
      if (travel > 4) { // ignore transitions that don't scroll (highlight already at anchor)
        out.push({
          at: round(t0),
          travelPx: round(travel),
          latencyMs: firstMove ? round(firstMove - t0) : null,
          settleMs: settleT ? round(settleT - t0) : null,
        });
      }
    }
    i++;
  }
  return out;
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const snippetId = await seedPassage();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 884, height: 1104 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/mp4", headers: { "X-Audio-Duration": "20.480" }, body: AUDIO_20S });
  });
  await page.goto(`${BASE}/passages/${snippetId}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid^="seg-"] [data-sentence]', { timeout: 20000 });
  await sleep(600);

  await page.evaluate(() => {
    const seg = document.querySelector('[data-testid^="seg-"]');
    let scr = seg?.parentElement;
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
  });

  const cdp = await context.newCDPSession(page);
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });

  await page.getByTestId("snippet-play").click({ delay: 30 });
  await page.waitForFunction(() => { const a = document.querySelector("audio"); return a && !a.paused && a.currentTime > 0; }, null, { timeout: 20000 });
  await sleep(SECS * 1000);

  const rec = await page.evaluate(() => { cancelAnimationFrame(window.__spRAF); return window.__spRec; });
  await browser.close();

  fs.writeFileSync(path.join(OUT, "rec.json"), JSON.stringify(rec));
  const transitions = analyzeTransitions(rec);
  const dts = []; for (let k = 1; k < rec.length; k++) dts.push(rec[k].t - rec[k - 1].t);
  const lat = transitions.map((t) => t.latencyMs).filter((x) => x != null);
  const set = transitions.map((t) => t.settleMs).filter((x) => x != null);
  const summary = {
    port: PORT, cpu: CPU, secs: SECS, snippetId,
    frames: rec.length,
    frameDt: { median: round(median(dts)), p95: round(percentile(dts, 95)), p99: round(percentile(dts, 99)), max: round(Math.max(...dts)) },
    jankFramesPct33: round(100 * dts.filter((d) => d > 33).length / dts.length),
    jankFramesPct50: round(100 * dts.filter((d) => d > 50).length / dts.length),
    transitions: transitions.length,
    latencyMs: lat.length ? { median: round(median(lat)), p95: round(percentile(lat, 95)), max: round(Math.max(...lat)) } : null,
    settleMs: set.length ? { median: round(median(set)), p95: round(percentile(set, 95)), max: round(Math.max(...set)) } : null,
  };
  console.log(JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(OUT, "transitions.json"), JSON.stringify(transitions, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
