#!/usr/bin/env bash
# Measures per-core CPU utilization (from /proc/stat deltas) AND wall-clock while
# running the full Playwright suite, for two cases:
#   ALL   — server unpinned (uses both cores); answers "are both cores saturated?"
#   CPU0  — server + workers pinned to cpu0; answers "does 1 core saturate, and do
#           extra workers fill its idle time (I/O overlap)?"
# Caveat: Postgres/Docker is NOT pinned, so in CPU0 mode the DB work lands on the
# other core (realistic — the DB is a separate service).
set -u
cd /home/claude/projects/instrumentation
OUT=/tmp/cpu-measure-results.txt
: > "$OUT"
echo "CPU measurement — host has $(nproc) CPUs" | tee -a "$OUT"

# per-core busy/total from /proc/stat: busy=user+nice+system+irq+softirq, total=busy+idle+iowait
snap() { awk '/^cpu[0-9]/{busy=$2+$3+$4+$7+$8; tot=busy+$5+$6; print $1, busy, tot}' /proc/stat; }

kill_mine() {
  for pid in $(pgrep -f "next" 2>/dev/null); do
    [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null
  done
}

run_case() { # $1=mode(all|cpu0) $2=W
  local mode=$1 W=$2 pin=""
  [ "$mode" = "cpu0" ] && pin="taskset -c 0"
  rm -rf test-results
  snap > /tmp/stat_before
  local start; start=$(date +%s)
  $pin npx playwright test --workers="$W" --retries=0 --reporter=dot > "/tmp/cpu-$mode-w$W.log" 2>&1
  local end; end=$(date +%s)
  snap > /tmp/stat_after
  local res; res=$(grep -E "[0-9]+ (passed|failed|skipped)" "/tmp/cpu-$mode-w$W.log" | tail -1 | tr -s ' ')
  local util; util=$(awk 'NR==FNR{b[$1]=$2;t[$1]=$3;next}{db=$2-b[$1];dt=$3-t[$1];if(dt>0){p=100*db/dt;s+=p;n++;printf "%s=%2d%% ",$1,p}}END{if(n)printf "avg=%2d%%",s/n}' /tmp/stat_before /tmp/stat_after)
  printf "[%-4s] W=%-2s %3ds | %s | %s\n" "$mode" "$W" "$((end-start))" "$util" "$res" | tee -a "$OUT"
}

kill_mine; sleep 2
DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 npm run start > /tmp/cm-server.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done
export BASE_URL=http://localhost:3000
echo "== ALL CORES (server unpinned) ==" | tee -a "$OUT"
for W in 1 2 4; do run_case all "$W"; done

kill_mine; sleep 2
DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 taskset -c 0 npm run start > /tmp/cm-server0.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done
echo "== SINGLE CORE (server+tests pinned to cpu0; DB on other core) ==" | tee -a "$OUT"
for W in 1 2 3 4; do run_case cpu0 "$W"; done

kill_mine
echo "DONE" | tee -a "$OUT"
