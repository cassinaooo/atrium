#!/usr/bin/env bash
# Start the Next.js dev server with auth bypass + log capture, optionally
# with the V8 inspector attached. Idempotent — kills only THIS project's
# existing dev server, picks a free port automatically so parallel agent
# sessions on the same box don't collide.
#
# Env:
#   INSPECT=1        attach V8 inspector (port chosen by Node, prints URL)
#   LOG=/tmp/path    log file (default: /tmp/dev-<hash>.log)
#   PORT=<n>         override port (default: random free port)

set -euo pipefail

# Project-scoped temp files so parallel workers don't stomp on each other.
PROJECT_HASH=$(echo "$PWD" | md5sum | cut -c1-8)
PID_FILE="/tmp/dev-server-${PROJECT_HASH}.pid"
PORT_FILE="/tmp/dev-server-${PROJECT_HASH}.port"
LOG="${LOG:-/tmp/dev-server-${PROJECT_HASH}.log}"

# Kill only this project's existing dev server (not other agents' servers).
if [[ -f "$PID_FILE" ]]; then
  OLD_PID=$(cat "$PID_FILE")
  kill "$OLD_PID" 2>/dev/null || true
  rm -f "$PID_FILE"
  sleep 1
fi

# Pick a free port if not specified.
if [[ -z "${PORT:-}" ]]; then
  PORT=$(python3 -c "import socket; s=socket.socket(); s.bind(('',0)); p=s.getsockname()[1]; s.close(); print(p)")
fi
echo "$PORT" > "$PORT_FILE"

NODE_OPTS=""
if [[ "${INSPECT:-}" == "1" ]]; then
  NODE_OPTS="--inspect=127.0.0.1:9229"
fi

nohup env DISABLE_AUTH=true PORT="$PORT" NODE_OPTIONS="$NODE_OPTS" npm run dev > "$LOG" 2>&1 &
PID=$!
disown $PID || true
echo "$PID" > "$PID_FILE"

# Wait for HTTP readiness (max ~20s).
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT/app" 2>/dev/null || echo 0)
  [[ "$CODE" =~ ^(200|307|308)$ ]] && break
  sleep 0.5
done

if ! curl -sf -o /dev/null "http://localhost:$PORT/app" 2>/dev/null; then
  CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT/app" 2>/dev/null || echo 0)
  if ! [[ "$CODE" =~ ^(200|307|308)$ ]]; then
    echo "Server did not become ready on port $PORT. Last lines of $LOG:" >&2
    tail -20 "$LOG" >&2
    exit 1
  fi
fi

echo "pid:        $PID"
echo "log:        $LOG"
echo "base_url:   http://localhost:$PORT"

if [[ "${INSPECT:-}" == "1" ]]; then
  for port in 9230 9229; do
    WS_URL=$(curl -s "http://127.0.0.1:$port/json/list" 2>/dev/null       | grep -oE '"webSocketDebuggerUrl"[^,}]*'       | grep -oE 'ws://[^"]*'       | head -1)
    if [[ -n "$WS_URL" ]] && curl -s "http://127.0.0.1:$port/json/list" | grep -q 'next/dist/server'; then
      echo "inspector:  $WS_URL"
      break
    fi
  done
fi
