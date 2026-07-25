---
name: feedback-random-ports
description: NEVER use fixed port 3000 for dev/prod servers — other agents share this VM; pick a random high port and point Playwright at it via BASE_URL
metadata: 
  node_type: memory
  type: feedback
  originSessionId: d2e855aa-0cba-4ba5-9f7f-d94b20c46d5a
---

Other agents run on this same VM. Binding the app to the default **:3000** collides
with theirs — and my `lsof`/`kill`/`pkill -f "next"` cleanup KILLED another agent's
running server. The owner caught it: "your ports are colliding with another agent
boss. use random ports for the love of god."

**How to apply:**
- Start my own server on a **random high port** (e.g. `PORT=$((30000 + RANDOM % 20000))`),
  never the default 3000.
- Point Playwright at it with `export BASE_URL=http://localhost:$PORT` — that makes
  `playwright.config.ts` skip its hardcoded `:3000` `webServer` block entirely
  (`webServer: process.env.BASE_URL ? undefined : {...}`).
- `next start` / `next dev` honor the `PORT` env var (or `-p`), so
  `PORT=$MYPORT npm run start` binds where I want.
- **NEVER** `pkill -f next` / `lsof -ti :3000 | xargs kill` for cleanup — that reaps
  OTHER agents' processes. Kill only MY server's own PID (capture it when I launch it).
  (`pkill -f` also kills my own shell — exit 144 — see [[feedback_shell_command_patterns]].)

**Implemented across the board (PR feature/passage-sr, commit 6badc13):** one
source of truth = `scripts/worker-ports.mjs` — `appPort()` = `20000 + md5(repoRoot)%30000`
(high range, clear of the Supabase 54320+ block; `PORT` env pins it). CLI form
`node scripts/worker-ports.mjs` prints the port for bash callers.
- `playwright.config.ts` derives `APP_PORT` by **shelling out** to the helper
  (`execSync`) — Playwright's config loader compiles a `.mjs` as CJS and throws
  `exports is not defined` on an ESM import, so DON'T `import` it there. baseURL +
  webServer.url + webServer.env.PORT all use it; `BASE_URL` still overrides.
- `package.json` `dev`/`start` route through `scripts/run-with-port.mjs` (sets PORT).
- perf-profile `_lib.sh` binds + waits on the hashed port; screenshot/adhoc `.mjs`
  default to it via `execSync('node scripts/worker-ports.mjs')` (run from repo root).
- `/run-with-logs` already drew a random free port per work-dir hash.

**Killing your own server: `$!` of `nohup npm run start &` is the npm WRAPPER pid —
killing it leaves the `next-server` grandchild alive, still serving the OLD build**
(stale-build false test results, see [[project-display-font-size]]). Find the real
listener on YOUR hashed port with `ss -ltnp | grep $PORT`, verify its ancestry is
yours, kill that pid — then confirm the served chunk hash matches `.next/static/`
before trusting any UI run.

Same isolation spirit as [[project-start-supabase-skill]] (per-worker Supabase stacks
on offset ports) and [[reference-start-supabase-offset0]].
