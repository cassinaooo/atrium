#!/usr/bin/env bash
# Decompose where per-test time goes. Runs the suite single-worker (uncontended) with
# the prod server logging, then aggregates server-side timing: page SSR (next.js
# framework ms vs application-code ms), API handler ms, and DB query ms. The remainder
# of wall-time is client-side (navigation + React hydration + render + Playwright waits).
set -u
cd /home/claude/projects/instrumentation
LOG=/tmp/wtg-server.log
kill_mine() { for pid in $(pgrep -f "next" 2>/dev/null); do [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null; done; }
kill_mine; sleep 2
DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 npm run start > "$LOG" 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done
export BASE_URL=http://localhost:3000
start=$(date +%s)
npx playwright test --workers=1 --retries=0 --reporter=dot > /tmp/wtg-tests.log 2>&1
end=$(date +%s)
kill_mine
echo "WALL=$((end-start))s  $(grep -E '[0-9]+ (passed|failed|skipped)' /tmp/wtg-tests.log | tail -1)"

node - "$LOG" <<'JS'
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const norm = p => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,':id').replace(/\/[0-9a-f]{16,}/gi,'/:hash').split('?')[0];
// Next request log:  " GET /path 200 in 123ms (next.js: 12ms, application-code: 45ms)"
const reqRe = /(GET|POST|PATCH|DELETE)\s+(\/\S*)\s+(\d{3})\s+in\s+([\d.]+)(m?s)(?:\s+\(next\.js:\s*([\d.]+)ms,\s*application-code:\s*([\d.]+)ms\))?/;
const pages = {}, apis = {}, dbs = {};
let nav=0, navMs=0, nextMs=0, appMs=0, apiN=0, apiMs=0, dbN=0, dbMs=0;
for (const ln of lines) {
  const m = ln.match(reqRe);
  if (m) {
    let [, method, path, , ms, unit, nx, ac] = m;
    ms = parseFloat(ms) * (unit==='s'?1000:1);
    const p = norm(path);
    if (p.startsWith('/api/')) { apiN++; apiMs+=ms; apis[method+' '+p]=(apis[method+' '+p]||{n:0,ms:0}); apis[method+' '+p].n++; apis[method+' '+p].ms+=ms; }
    else { nav++; navMs+=ms; if(nx)nextMs+=+nx; if(ac)appMs+=+ac; pages[p]=(pages[p]||{n:0,ms:0}); pages[p].n++; pages[p].ms+=ms; }
    continue;
  }
  if (ln.includes('"msg":"db.')) {
    try { const j=JSON.parse(ln); if(typeof j.ms==='number'){ dbN++; dbMs+=j.ms; dbs[j.msg]=(dbs[j.msg]||{n:0,ms:0}); dbs[j.msg].n++; dbs[j.msg].ms+=j.ms; } } catch {}
  }
}
const top = o => Object.entries(o).sort((a,b)=>b[1].ms-a[1].ms).slice(0,8)
  .map(([k,v])=>`    ${String(Math.round(v.ms)).padStart(6)}ms  ${String(v.n).padStart(3)}x  ${Math.round(v.ms/v.n)}ms avg  ${k}`).join('\n');
console.log(`\n=== SERVER-SIDE TOTALS (single-worker run) ===`);
console.log(`Page navigations (SSR): ${nav} reqs, ${(navMs/1000).toFixed(1)}s total  (next.js framework ${(nextMs/1000).toFixed(1)}s, application-code ${(appMs/1000).toFixed(1)}s)`);
console.log(`API handlers:           ${apiN} reqs, ${(apiMs/1000).toFixed(1)}s total`);
console.log(`DB queries:             ${dbN} queries, ${(dbMs/1000).toFixed(1)}s total`);
console.log(`\n--- top page routes (by total SSR time) ---\n${top(pages)}`);
console.log(`\n--- top API routes ---\n${top(apis)}`);
console.log(`\n--- DB by type ---\n${top(dbs)}`);
JS
echo "DONE"
