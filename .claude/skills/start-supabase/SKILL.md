---
name: start-supabase
description: Start a worker-isolated local Supabase stack. Each worker clone gets its own port block and Docker project-id derived from $PWD, so parallel agents never collide. Exports SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SECRET_KEY, and DATABASE_URL pointing at the local instance.
allowed-tools: [Bash]
---

# Start Supabase (isolated per worker)

Patches `supabase/config.toml` in-place with a worker-unique port block,
starts the local stack, and writes the Supabase keys into `.env.local`
(for `next dev`) and `.env.test` (for the test runner). Idempotent — safe to
call repeatedly.

## Steps

```bash
.claude/skills/start-supabase/scripts/start-supabase.sh
```

After it runs, the UI suite is turnkey — `.env.test` already points at this
worker's stack, so just run:

```bash
npx playwright test tests/integration/ui/<spec>.spec.ts
```

The script also prints the env vars on stdout, so you can still `eval` them
into the current shell if you want them exported (e.g. for api tests or ad-hoc
`supabase` CLI calls):

```bash
eval $(.claude/skills/start-supabase/scripts/start-supabase.sh)
```

## Notes

- Port block is derived from a hash of $PWD — deterministic, no coordination needed.
- Docker project-id is also hash-scoped so container names don't collide.
- `supabase/config.toml` is marked `git assume-unchanged` — it will not show as dirty or be committed.
- `.env.local` / `.env.test` are **merged**, not overwritten: only the Supabase keys are (re)written; any other lines you have (Google OAuth, Vertex creds, Sentry DSN, `AUTH_SECRET`) are preserved. Both are gitignored.
- `supabase db reset` is safe to run within your own worker; it only affects your containers.
