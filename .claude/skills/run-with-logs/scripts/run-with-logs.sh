#!/usr/bin/env bash
# Start the Next.js dev server with auth bypass + log capture, optionally
# with the V8 inspector attached. Idempotent — kills any existing dev server
# first, then re-launches.
#
# Env:
#   INSPECT=1        attach V8 inspector (port chosen by Node, prints URL)
#   LOG=/tmp/path    log file (default: /tmp/server.log)
#   PORT=3000        port for Next dev (default: 3000)
#
# Prints:
#   - log path
#   - inspector websocket URL (if INSPECT=1)
#   - PID

set -euo pipefail

LOG="${LOG:-/tmp/server.log}"
PORT="${PORT:-3000}"

# Kill any existing dev server (best-effort)
pkill -f "next dev" 2>/dev/null || true
sleep 1

NODE_OPTS=""
if [ "${INSPECT:-}" = "1" ]; then
  NODE_OPTS="--inspect=127.0.0.1:9229"
fi

# nohup + disown so the server outlives this script invocation
nohup env DISABLE_AUTH=true NODE_OPTIONS="$NODE_OPTS" npm run dev > "$LOG" 2>&1 &
PID=$!
disown $PID || true

# Wait for HTTP readiness (max ~20s — dev cold-start can be slow)
for i in $(seq 1 40); do
  if curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT" | grep -q '200\|307'; then
    break
  fi
  sleep 0.5
done

if ! curl -sf -o /dev/null "http://localhost:$PORT" 2>/dev/null \
  && ! curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT" | grep -q '200\|307'; then
  echo "Server did not become ready on port $PORT. Last lines of $LOG:" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

echo "pid:        $PID"
echo "log:        $LOG"
echo "base_url:   http://localhost:$PORT"

if [ "${INSPECT:-}" = "1" ]; then
  # Find the worker inspector — npm spawns a child, so the real Next.js
  # process is on the next free port (typically 9230).
  for port in 9230 9229; do
    WS_URL=$(curl -s "http://127.0.0.1:$port/json/list" 2>/dev/null \
      | grep -oE '"webSocketDebuggerUrl"[^,}]*' \
      | grep -oE 'ws://[^"]*' \
      | head -1)
    if [ -n "$WS_URL" ] && curl -s "http://127.0.0.1:$port/json/list" | grep -q 'next/dist/server'; then
      echo "inspector:  $WS_URL"
      break
    fi
  done
fi
