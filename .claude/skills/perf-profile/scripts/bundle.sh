#!/usr/bin/env bash
# Break down the CLIENT JS bundle by npm package. Builds a prod bundle WITH client
# source maps (via ANALYZE_SM=1, which next.config.ts reads — no file mutation, so a
# killed build can't leave the config dirty), then attributes every source module to
# its package via the maps' sourcesContent (robust, no external tool). Usage: bundle.sh
set -u
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$DIR/_lib.sh"

echo "[perf] building with source maps (clean build; ~2-4 min)..."
kill_app; rm -rf .next # avoid a stale lock from a prior killed build
ANALYZE_SM=1 NEXT_PUBLIC_SENTRY_DISABLED=1 npm run build >/tmp/perf-bundle-build.log 2>&1 || { echo "build failed:"; tail -6 /tmp/perf-bundle-build.log; exit 1; }

echo "Minified client JS on disk: $(find .next/static/chunks -name '*.js' -printf '%s\n' | awk '{s+=$1}END{printf "%.2f MB\n",s/1048576}')"
node - <<'JS'
const fs=require('fs'), path=require('path');
const dir='.next/static/chunks';
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>{const p=path.join(d,e.name);return e.isDirectory()?walk(p):[p];});
const maps=walk(dir).filter(f=>f.endsWith('.js.map'));
const pkg={}; let total=0;
for(const mp of maps){ let j; try{j=JSON.parse(fs.readFileSync(mp,'utf8'));}catch{continue;}
  const src=j.sources||[], content=j.sourcesContent||[];
  for(let i=0;i<src.length;i++){ const len=(content[i]||'').length; if(!len)continue; total+=len;
    const m=src[i].match(/node_modules\/(\.pnpm\/)?((@[^/]+\/[^/@]+)|([^/]+))/);
    const name=m?m[2]:(src[i].includes('/src/')?'(our app: src/)':'(other)');
    pkg[name]=(pkg[name]||0)+len; }}
console.log(`Original source attributed: ${(total/1048576).toFixed(2)} MB across ${maps.length} chunk maps`);
console.log('--- top 25 by original-source size (proxy for bundle weight) ---');
Object.entries(pkg).sort((a,b)=>b[1]-a[1]).slice(0,25).forEach(([k,v])=>console.log(`${(v/1024).toFixed(0).padStart(7)} KB  ${k}`));
JS
