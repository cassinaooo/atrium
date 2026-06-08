#!/usr/bin/env bash
# Worker-count sweep for the Playwright UI suite (prod-build server, per-run).
# Measures wall-clock + pass/fail at each worker count to find diminishing returns.
set -u
cd /home/claude/projects/instrumentation
RESULTS=/tmp/sweep-results.txt
: > "$RESULTS"
echo "worker-sweep on $(nproc) CPUs" | tee -a "$RESULTS"

free_port() {
  for pid in $(pgrep -f "next" 2>/dev/null); do
    [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null
  done
  sleep 2
}

for W in 1 2 3 4 6 8; do
  free_port
  rm -rf test-results
  start=$(date +%s)
  CI=1 DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 \
    npx playwright test --workers="$W" --retries=0 > "/tmp/sweep-w$W.log" 2>&1
  code=$?
  end=$(date +%s)
  elapsed=$((end - start))
  summary=$(grep -E "[0-9]+ (passed|failed|skipped)" "/tmp/sweep-w$W.log" | tail -1 | tr -s ' ')
  printf "workers=%-2s  %3ds  exit=%s  %s\n" "$W" "$elapsed" "$code" "$summary" | tee -a "$RESULTS"
done
echo "DONE" | tee -a "$RESULTS"
