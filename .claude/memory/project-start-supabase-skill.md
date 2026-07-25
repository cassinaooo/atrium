---
name: project-start-supabase-skill
description: /start-supabase gives each worker an isolated Supabase stack — fixed; plus the 2-full-stack VM limit
metadata: 
  node_type: memory
  type: project
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

`/start-supabase` (`.claude/skills/start-supabase/scripts/start-supabase.sh`) gives each
worker clone an **isolated** stack: a deterministic port block + unique Docker project-id
derived from `$PWD`, so parallel agents don't collide on the shared `:54321` stack /
`test-user`. It patches `supabase/config.toml` (marked `assume-unchanged`) and prints
`export` lines (URL, publishable/secret keys, DATABASE_URL).

**Was broken, now FIXED** (PR `chore/fix-start-supabase-skill`): the Python heredoc had lost
all interpolation — `pathlib.Path("")` (empty) and blank regex replacements, so it would
have wiped project_id + ports instead of offsetting them; it also grepped the legacy
`anon`/`service_role` keys instead of this app's publishable/secret. Fixed by passing values
via env into a quoted heredoc and reading creds via `supabase status -o env`.

**The committed stack is now LEAN** (PR `chore/lean-supabase-test-stack`, #69):
`config.toml` ships with `realtime`/`studio`/`inbucket`/`edge_runtime`/`analytics` **disabled**
— the test suite only needs `db` + `kong` + `rest` + `auth` (+ the storage schema; keep
`[storage] enabled = true`, a migration references `storage.objects`). The app uses no
realtime; storage is server-only and stubbed in tests. A dev who wants the Studio UI flips
`[studio] enabled = true` locally.

**Why it matters:** the FULL stack couldn't run twice on this VM — `analytics` (Logflare/BEAM)
+ storage healthchecks time out under the 2-stack CPU burst on 2 cores and `supabase start`
rolls back (the `:long_message_queue` BEAM warning is the tell). A LEAN stack **coexists with
another stack with zero failures** — verified — so per-worker isolated stacks now work for
parallel agents, and CI's `ui` job dropped **7.3 → 5.5 min**.

**CI caching — DON'T cache the Postgres volume (measured wash).** The `ui` job's
`supabase start` is ~75s = ~15s image pull (already lean, from ghcr) + ~40s Postgres
`initdb`+migrations+seed + ~26s boot/health. Caching the migrated DB volume (PR #71,
tested) correctly skips migrations on a hit, but restoring the multi-hundred-MB data dir
(cache download + untar) costs ~as much as re-initializing → step stays ~73s, and the
miss path gets slower. The cost is Postgres RUNTIME init, not a download, so it's not
cacheable. What DID help: caching `~/.cache/ms-playwright` (browser download, ~15-20s on
the install step). BUT the ui-job TOTAL barely moved (~5.5min) because it's dominated by
~5min of SERIAL test execution — the real lever for CI time is **parallelism**
(data-independent tests + `workers>1`), not caching. See [[feedback-test-quality]].

**Startup timings (lean, 2-core VM):** fresh start (initdb + migrations + seed) ~69s; warm
restart (volume persists) ~26s; kept-running ~0 per test run. Container count is NOT the
wall-clock bottleneck — Postgres init + the CLI's healthcheck polling is. So keep a worker's
stack UP and reuse it; the 69s is a one-time cost. (Local: TTS tests stub the route, so you can
also `-x storage-api -x imgproxy` to skip the storage container entirely.)

**Why:** a deterministic port offset (`(md5($PWD) % 20) * 10`) keeps `:54321` for offset 0,
so a worker whose offset is 0 still clashes with a running default stack — prefer letting the
default stack go unused and have every worker run its own. See [[project-first-run-setup]].
