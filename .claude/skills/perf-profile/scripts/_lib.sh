#!/usr/bin/env bash
# Shared helpers for the perf-profile skill. Source this from the mode scripts.
# All measurements run against a PRODUCTION build + `npm run start` (never `next dev`,
# whose on-demand route compile pollutes timings) with auth stubbed and telemetry off.
set -u
# Default to the repo this skill lives in (four dirs up from scripts/) so the
# skill works from ANY worktree clone — the old hardcoded clone path broke it
# on sibling clones. An explicit PROJECT_DIR still overrides.
_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${PROJECT_DIR:-$(cd "$_LIB_DIR/../../../.." && pwd)}"
cd "$PROJECT_DIR"

# Per-working-tree app port (see scripts/worker-ports.mjs) so this harness never
# collides with another agent's clone on :3000. `npm run start` binds the same
# port because run-with-port.mjs honours the exported PORT.
APP_PORT="${PORT:-$(node scripts/worker-ports.mjs 2>/dev/null || echo 3000)}"
export PORT="$APP_PORT"
export BASE_URL="${BASE_URL:-http://localhost:$APP_PORT}"

# Kill only THIS project's Next processes (spare any sibling app on the VM).
kill_app() {
  for pid in $(pgrep -f "next" 2>/dev/null); do
    [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "$PROJECT_DIR" ] && kill -9 "$pid" 2>/dev/null
  done
  return 0 # never let a no-match make a trap-on-EXIT report failure
}

# Build a prod bundle unless one already exists (REBUILD=1 forces). Telemetry off so
# the build matches CI's test build (and Sentry is tree-shaken out).
build_app() {
  if [ "${REBUILD:-0}" = "1" ] || [ ! -f .next/BUILD_ID ]; then
    echo "[perf] building production bundle..." >&2
    NEXT_PUBLIC_SENTRY_DISABLED=1 npm run build >/tmp/perf-build.log 2>&1 || { echo "build failed (see /tmp/perf-build.log)" >&2; tail -5 /tmp/perf-build.log >&2; return 1; }
  fi
}

# Start the prod server in the background of the CURRENT script process (lives for the
# script's duration). Waits until it answers.
start_app() {
  kill_app; sleep 1
  # Mirror the playwright.config webServer env (throwaway VAPID test keypair +
  # MCP secret + auth/posthog stubs): without them exactly two specs fail —
  # notifications (no VAPID key served → its 20s waitForResponse TIMEOUT also
  # poisons the "slowest tests" ranking) and the MCP OAuth discovery (500s).
  # See project-ui-test-run-modes ("BASE_URL runs skip the webServer env").
  DISABLE_AUTH=true \
  NEXT_PUBLIC_SENTRY_DISABLED=1 \
  NEXT_PUBLIC_POSTHOG_DISABLED=1 \
  POSTHOG_DISABLED=1 \
  AUTH_SECRET="${AUTH_SECRET:-test-secret-must-be-at-least-32-characters-pad}" \
  AUTH_GOOGLE_ID="${AUTH_GOOGLE_ID:-dummy-google-client-id}" \
  AUTH_GOOGLE_SECRET="${AUTH_GOOGLE_SECRET:-dummy-google-client-secret}" \
  MCP_AUTH_SECRET="${MCP_AUTH_SECRET:-test-mcp-auth-secret-at-least-32-characters-pad}" \
  VAPID_PUBLIC_KEY="${VAPID_PUBLIC_KEY:-BE9HhsYS3tAHtbcr72fyO8CM6zES-J-ssPRTj-Uqm2DrqrNEEsSwub5Hh257sriMGj6gnOr5mkx-p0hQX7ZArJc}" \
  VAPID_PRIVATE_KEY="${VAPID_PRIVATE_KEY:-UAn00UmC5Lwmcvt5bwHQQDQQTePcfa6dGERw1c3Bdmc}" \
  VAPID_SUBJECT="${VAPID_SUBJECT:-mailto:test@test.com}" \
  npm run start >"${SERVER_LOG:-/tmp/perf-server.log}" 2>&1 &
  for _ in $(seq 1 60); do curl -sf "$BASE_URL/login" -o /dev/null 2>/dev/null && return 0; sleep 1; done
  echo "[perf] server failed to start (see ${SERVER_LOG:-/tmp/perf-server.log})" >&2
  return 1
}

# REST helpers against the local test Supabase stack (creds from .env.test).
supa_url() { grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.test | cut -d= -f2; }
supa_key() { grep '^SUPABASE_SECRET_KEY=' .env.test | cut -d= -f2; }

# users.id for worker 0's seeded user — pages render this user's data via the cookie.
worker0_uid() {
  curl -s "$(supa_url)/rest/v1/users?google_id=eq.test-user-w0&select=id" \
    -H "apikey: $(supa_key)" -H "Authorization: Bearer $(supa_key)" \
    | node -e 'process.stdin.on("data",d=>{try{console.log(JSON.parse(d)[0].id)}catch{console.log("")}})'
}

# Seed one link item for worker 0 so list pages aren't empty. Idempotent-ish.
seed_one_item() {
  local uid; uid=$(worker0_uid); [ -z "$uid" ] && return 0
  curl -s "$(supa_url)/rest/v1/items" -X POST \
    -H "apikey: $(supa_key)" -H "Authorization: Bearer $(supa_key)" -H "Content-Type: application/json" \
    -d "{\"user_id\":\"$uid\",\"type\":\"link\",\"title\":\"perf probe\",\"url\":\"https://x\",\"position\":1,\"is_read\":false}" -o /dev/null
}
