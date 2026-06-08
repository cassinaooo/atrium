#!/usr/bin/env bash
# Measure pure server render time (TTFB) for the main routes by curling the prod
# server directly with a worker cookie — no browser, so this isolates SSR + DB from
# client hydration/render. Pages are small, so time_total ≈ server time.
set -u
cd /home/claude/projects/instrumentation
URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.test | cut -d= -f2)
KEY=$(grep '^SUPABASE_SECRET_KEY=' .env.test | cut -d= -f2)
kill_mine() { for pid in $(pgrep -f "next" 2>/dev/null); do [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null; done; }
kill_mine; sleep 2
DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 npm run start > /tmp/ssr-server.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done

UID=$(curl -s "$URL/rest/v1/users?google_id=eq.test-user-w0&select=id" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" | node -e 'process.stdin.on("data",d=>console.log(JSON.parse(d)[0].id))')
curl -s "$URL/rest/v1/items" -X POST -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d "{\"user_id\":\"$UID\",\"type\":\"link\",\"title\":\"SSR probe\",\"url\":\"https://x\",\"position\":1,\"is_read\":false}" -o /dev/null
SID=$(curl -s "$URL/rest/v1/snippets" -X POST -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "Prefer: return=representation" \
  -d "{\"user_id\":\"$UID\",\"title\":\"SSR snippet\",\"body_markdown\":\"hello world\",\"position\":1}" | node -e 'process.stdin.on("data",d=>{try{console.log(JSON.parse(d)[0].id)}catch{console.log("")}})')

probe() { # path
  local p=$1 t
  curl -s -b "test-worker=w0" -o /dev/null -w "" "http://localhost:3000$p" # warm
  local sum=0
  for r in 1 2 3; do
    t=$(curl -s -b "test-worker=w0" -o /dev/null -w "%{time_total}" "http://localhost:3000$p")
    sum=$(node -e "console.log($sum + $t)")
  done
  printf "  %5dms  %s\n" "$(node -e "console.log(Math.round($sum/3*1000))")" "$p"
}
echo "=== SSR TTFB (server render, no browser; avg of 3 warm hits) ==="
probe "/"
probe "/snippets"
probe "/archive"
probe "/shared"
[ -n "$SID" ] && probe "/snippets/$SID"
kill_mine
echo DONE
