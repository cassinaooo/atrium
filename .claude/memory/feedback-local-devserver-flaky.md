---
name: local-devserver-flaky
description: "Local next-dev server is unstable under Playwright load on this VM — detach it, point Playwright at it via BASE_URL, restart when degraded; CI prod-mode is the authoritative green"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: ef3a54eb-85c8-41db-b75c-febb6db0cdff
---

**The local `next dev` server is flaky for UI tests on this VM** (memory-
constrained — same class as the lean-supabase caveat). Two recurring failure
modes seen while iterating, both infra not code:

1. A dev server started inside a Bash call with `nohup … &` gets **reaped**
   between tool calls / **SIGTERM'd (exit 143)** under Playwright load → tests
   fail `ERR_CONNECTION_REFUSED`. An untouched test failing the same way is the
   tell it's the server, not your change.
2. A server can **degrade in place**: still answers `/` 200 but routes won't
   render items within 20s, and client handlers silently no-op (e.g. a dialog
   won't open). Restarting fixes it.

**How to work around it:**
- Start the dev server with the Bash tool's `run_in_background: true` (proper
  detach), `export DISABLE_AUTH=true` first, wait for `:3000` to return 200.
- Run Playwright with `export BASE_URL=http://localhost:3000` so the config's
  `webServer` is skipped and Playwright **never owns/kills** your server.
- Use `--workers=1` (or 2) to avoid load-induced death; run small `-g` slices.
- If results look wrong (connection refused, or a feature that passed earlier
  now no-ops), **restart the server and retry once** before debugging code.
  Kill by PID from `ss -ltnp | grep :3000` — `pkill -f next` destabilizes the
  agent shell (exit 144).

**Prod-build screenshots (the pg.ts `toISOString` 500 forces it):** the home
`/api/snippets` (and snippet pages) 500 under `next dev` on this VM, so home
shows only skeletons — you MUST screenshot against a `npm run build` +
`npm run start` prod server. Two traps when rebuilding to re-shoot:
1. **Zombie server serves stale chunks.** A prior `next-server` still bound to
   the port serves cached HTML referencing chunk hashes the new build deleted →
   `_next/static/chunks/*.js` return **500 with `text/plain`** → "Refused to
   execute script … MIME type" → React never hydrates → skeletons only. Before
   restarting, `pkill -9 -f next-server` **and** `lsof -ti :$PORT | xargs -r kill -9`,
   confirm the port is clear, then verify the NEW `webpack-<hash>.js` serves 200.
2. **Disk fills** (`npm run build` → `ENOSPC`, root at 100%). `npm cache clean
   --force` reclaims ~600MB — enough for a build.

**Authoritative check = CI** (prod build, deterministic, `workers:4`). Don't
trust a single flaky local UI run as red; confirm against CI. Relates to
[[workflow-efficiency]], [[project-ui-test-run-modes]].
