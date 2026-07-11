#!/usr/bin/env bash
# Profile the Playwright UI suite against a prod build. Modes:
#   sweep    wall-clock vs worker count → find the knee / diminishing returns
#   cpu      per-core %busy during a run → CPU-bound vs I/O-bound diagnosis
#   slowest  per-test durations → find long-pole tests
# Usage: suite.sh [sweep|cpu|slowest] [worker-counts...]   (default: sweep "1 2 4")
set -u
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$DIR/_lib.sh"
MODE="${1:-sweep}"; shift || true
WORKERS="${*:-1 2 4}"

build_app || exit 1
start_app || exit 1
# BASE_URL is exported by _lib.sh (per-working-tree app port).
trap kill_app EXIT

case "$MODE" in
  sweep)
    echo "worker sweep ($(nproc) CPUs) — wall-clock per worker count:"
    for w in $WORKERS; do
      rm -rf test-results
      s=$(date +%s)
      npx playwright test --workers="$w" --retries=0 --reporter=dot >"/tmp/perf-sweep-w$w.log" 2>&1
      e=$(date +%s)
      printf "  workers=%-3s %4ds  %s\n" "$w" "$((e-s))" "$(grep -E '[0-9]+ (passed|failed|skipped)' "/tmp/perf-sweep-w$w.log" | tail -1 | tr -s ' ')"
    done
    echo "Read: if wall-clock stops dropping (or rises) past N, N is the knee. Best ≈ #cores."
    ;;
  cpu)
    # per-core busy% from /proc/stat deltas across one run (default 2 workers)
    snap(){ awk '/^cpu[0-9]/{b=$2+$3+$4+$7+$8;t=b+$5+$6;print $1,b,t}' /proc/stat; }
    w="${WORKERS%% *}"; [ "$w" = "1 2 4" ] && w=2
    rm -rf test-results; snap >/tmp/perf-stat0
    npx playwright test --workers="$w" --retries=0 --reporter=dot >/tmp/perf-cpu.log 2>&1
    snap >/tmp/perf-stat1
    echo "per-core %busy during a workers=$w run:"
    awk 'NR==FNR{b[$1]=$2;t[$1]=$3;next}{db=$2-b[$1];dt=$3-t[$1];if(dt>0)printf "  %s = %d%%\n",$1,100*db/dt}' /tmp/perf-stat0 /tmp/perf-stat1
    echo "Read: cores near ~100% even at low workers ⇒ CPU-bound (more workers won't help)."
    echo "Deeper: pin server+tests to one core with 'taskset -c 0' to isolate single-core headroom."
    ;;
  slowest)
    rm -rf test-results
    npx playwright test --workers="${WORKERS%% *}" --retries=0 --reporter=list >/tmp/perf-slowest.log 2>&1
    echo "slowest 15 tests:"
    sed -E 's/\x1b\[[0-9;]*m//g' /tmp/perf-slowest.log | grep -E "✓|✘" \
      | grep -oE '.*\([0-9.]+m?s\)$' \
      | awk '{l=$0; if(match(l,/\(([0-9.]+)ms\)$/,m))v=m[1]; else if(match(l,/\(([0-9.]+)s\)$/,m))v=m[1]*1000; else next; sub(/.*› /,"",l); printf "%6d ms  %s\n",v,l}' \
      | sort -rn | head -15
    ;;
  *) echo "unknown mode '$MODE' (sweep|cpu|slowest)"; exit 2;;
esac
