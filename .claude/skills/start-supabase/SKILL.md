---
name: start-supabase
description: Start a worker-isolated local Supabase stack. Each worker clone gets its own port block and Docker project-id derived from $PWD, so parallel agents never collide. Exports SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SECRET_KEY, and DATABASE_URL pointing at the local instance.
allowed-tools: [Bash]
---

# Start Supabase (isolated per worker)

Patches `supabase/config.toml` in-place with a worker-unique port block,
then starts the local stack. Idempotent — safe to call repeatedly.

## Steps

```bash
.claude/skills/start-supabase/scripts/start-supabase.sh
```

The script prints all relevant env vars. Export them before running tests:

```bash
eval $(.claude/skills/start-supabase/scripts/start-supabase.sh)
npm run test:ui -- myspec.spec.ts
```

## Notes

- Port block is derived from a hash of $PWD — deterministic, no coordination needed.
- Docker project-id is also hash-scoped so container names don't collide.
- `supabase/config.toml` is marked `git assume-unchanged` — it will not show as dirty or be committed.
- `supabase db reset` is safe to run within your own worker; it only affects your containers.
