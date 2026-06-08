#!/usr/bin/env bash
# Measure the NET effect of skipping minification (TEST_BUILD=1): build time AND
# suite time, for minified vs unminified, back-to-back. The risk is that bigger
# unminified bundles slow the (client-CPU-bound) suite, offsetting the build saving.
set -u
cd /home/claude/projects/instrumentation
OUT=/tmp/minify-results.txt; : > "$OUT"
export NEXT_PUBLIC_SENTRY_DISABLED=1
kill_mine(){ for pid in $(pgrep -f "next" 2>/dev/null); do [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null; done; }

run() { # $1=label  $2=TEST_BUILD(0/1)
  kill_mine; sleep 2
  t0=$(date +%s)
  TEST_BUILD="$2" npm run build > "/tmp/mb-$1.log" 2>&1
  t1=$(date +%s)
  sz=$(du -sh .next/static 2>/dev/null | cut -f1)
  DISABLE_AUTH=true npm run start > "/tmp/ms-$1.log" 2>&1 &
  for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done
  rm -rf test-results
  s0=$(date +%s)
  BASE_URL=http://localhost:3000 npx playwright test --workers=2 --retries=0 --reporter=dot > "/tmp/mt-$1.log" 2>&1
  s1=$(date +%s)
  kill_mine
  res=$(grep -E "[0-9]+ (passed|failed)" "/tmp/mt-$1.log" | tail -1 | tr -s ' ')
  printf "%-10s build=%3ds  static=%-7s  suite(W2)=%3ds  %s\n" "$1" "$((t1-t0))" "$sz" "$((s1-s0))" "$res" | tee -a "$OUT"
}

run minified 0
run unminified 1
echo DONE | tee -a "$OUT"
