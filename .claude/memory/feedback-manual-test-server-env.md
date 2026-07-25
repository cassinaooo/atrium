---
name: feedback-manual-test-server-env
description: "A hand-started BASE_URL prod server misses playwright.config webServer env (VAPID, MCP secret…) — replicate it or specs fail confusingly; /start-supabase OVERWRITES .env.local"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 71acb0c5-9ccf-4a7d-8962-8fa37314405d
---

Running UI specs against a hand-started server (`export BASE_URL=… npx playwright test`)
skips playwright.config.ts's `webServer.env` — which injects VAPID_* test keys,
POSTHOG/SENTRY kill-switches, DISABLE_AUTH. ci.yml's ui job adds AUTH_SECRET,
AUTH_GOOGLE_*, MCP_AUTH_SECRET. A server missing these fails specs in misleading ways:
notifications.spec times out (vapid serves null → subscribe no-ops), every
/api/oauth/* route 500s (`MCPAUTH_SECRET must be set in production`).

**Also:** the /start-supabase skill REWRITES `.env.local`/`.env.test` with only the
stack's Supabase vars — any MCPAUTH/VAPID/etc. previously there is gone.

**How to apply:** start manual test servers via a wrapper that exports the union of
playwright.config webServer.env + ci.yml ui-job env (pattern kept at
`/tmp/start-atrium-test-server.sh`, recreate as needed). Kill/verify the old server
actually released the port before `npm run start` — a stale next-server silently
serves the OLD build and "Exit 1 (EADDRINUSE)" from the new one is easy to miss;
verify with `ss -tlnp | grep <port>` + `tr '\0' '\n' < /proc/<pid>/environ | grep VAPID`.
Related: [[feedback-local-devserver-flaky]], [[feedback-dont-kill-others-processes]].
