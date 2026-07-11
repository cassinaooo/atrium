// Per-route page-load attribution. Fresh (cold-cache) context per measurement, like a
// real test. Reports server TTFB vs client main-thread CPU (JS exec/layout) vs JS
// payload, and which /api/* the client re-fetches after SSR. Run via page-load.sh.
import { chromium } from "@playwright/test";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const browser = await chromium.launch();

// warm the server so TTFB isn't first-hit inflated
{ const c = await browser.newContext({ baseURL: BASE }); await c.addCookies([{ name: "test-worker", value: "w0", url: BASE }]); const p = await c.newPage(); await p.goto("/").catch(() => {}); await c.close(); }

async function once(path, sel) {
  const ctx = await browser.newContext({ baseURL: BASE });
  await ctx.addCookies([{ name: "test-worker", value: "w0", url: BASE }]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  const api = [];
  page.on("request", (r) => { const u = r.url(); if (u.includes("/api/")) api.push(u.split("/api/")[1].split("?")[0]); });
  const t0 = Date.now();
  await page.goto(path, { waitUntil: "commit" });
  await page.locator(sel).first().waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  const visible = Date.now() - t0;
  await page.waitForTimeout(800); // let hydration + client fetches settle
  const nav = await page.evaluate(() => ({ ttfb: Math.round(performance.getEntriesByType("navigation")[0].responseStart) }));
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  const ms = (s) => Math.round((s || 0) * 1000);
  const js = await page.evaluate(() => { let d = 0; for (const e of performance.getEntriesByType("resource")) if (e.initiatorType === "script" || e.name.includes("/_next/static")) d += e.decodedBodySize || 0; return Math.round(d / 1024); });
  await ctx.close();
  return { ttfb: nav.ttfb, visible, script: ms(m.ScriptDuration), layout: ms(m.LayoutDuration), task: ms(m.TaskDuration), js, api };
}

const routes = JSON.parse(process.argv[2] || '[["/","[data-testid=item-card]"],["/snippets","[data-testid=new-snippet-fab]"]]');
for (const [path, sel] of routes) {
  const reps = [await once(path, sel), await once(path, sel)];
  const avg = (k) => Math.round((reps[0][k] + reps[1][k]) / 2);
  console.log(`\n[${path}] (avg of 2, cold-cache contexts)`);
  console.log(`  server TTFB ${avg("ttfb")}ms | wall→visible ${avg("visible")}ms`);
  console.log(`  main-thread CPU: JS-exec ${avg("script")}ms · Layout ${avg("layout")}ms · Task-total ${avg("task")}ms`);
  console.log(`  JS decoded ${avg("js")}KB | client /api re-fetch after SSR: [${reps[0].api.join(", ") || "none"}]`);
}
await browser.close();
console.log("\nRead: tiny TTFB + big JS/CPU ⇒ client-bound. A /api re-fetch of data the page already SSR'd ⇒ double-fetch.");
