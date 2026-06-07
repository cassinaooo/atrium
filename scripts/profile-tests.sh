#!/usr/bin/env bash
# Per-test duration profile (list reporter) against the prod server, to find the
# long-pole tests worth optimizing. Also estimates fixture overhead by counting
# the wipeUser REST DELETEs the server logged.
set -u
cd /home/claude/projects/instrumentation
for pid in $(pgrep -f "next" 2>/dev/null); do
  [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null
done
sleep 2
DISABLE_AUTH=true NEXT_PUBLIC_SENTRY_DISABLED=1 npm run start > /tmp/prof-server.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3000/login -o /dev/null 2>/dev/null && break; sleep 1; done
export BASE_URL=http://localhost:3000
npx playwright test --workers=2 --retries=0 --reporter=list > /tmp/prof.log 2>&1
for pid in $(pgrep -f "next" 2>/dev/null); do
  [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "/home/claude/projects/instrumentation" ] && kill -9 "$pid" 2>/dev/null
done
echo "PROFILE DONE"
