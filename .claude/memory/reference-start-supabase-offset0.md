---
name: reference-start-supabase-offset0
description: In the a11y-ux worktree /start-supabase picks port offset 0 → collides with the base stack; patch config.toml to a free offset manually
metadata: 
  node_type: memory
  type: reference
  originSessionId: d2e855aa-0cba-4ba5-9f7f-d94b20c46d5a
---

`/start-supabase` derives its port block from `(md5($PWD) % 20) * 10`. For **`/home/claude/projects/a11y-ux`** this hashes to **offset 0**, so it keeps the DEFAULT ports (API 54321 / DB 54322) — which collide with the base `reader-app` Supabase stack already bound there → `supabase start` fails "port 54322 already allocated" and NO `.env.local`/`.env.test` get written (so `next dev` then 500s with "Missing DATABASE_URL").

**Fix that worked (offset 100, ports were free):** manually patch `supabase/config.toml` ports (api 54421, db 54422, shadow 54420, pooler 54429, studio 54423, inbucket 54424, analytics 54427, inspector 8183), `git update-index --assume-unchanged supabase/config.toml`, set `[analytics] enabled=false`, then `supabase start -x storage-api -x imgproxy` (VM can't run multiple FULL stacks — other worktrees' stacks are usually already up; DO NOT kill them). Then hand-write `.env.local`+`.env.test` from the `supabase status -o env` values (SUPABASE_URL/NEXT_PUBLIC_*/SECRET_KEY/ANON_KEY/DATABASE_URL/SUPABASE_JWT_SECRET/AUTH_SECRET). Check a candidate offset is free first with `/dev/tcp` probes.

Reminder that still applies: UI e2e MUST run on a **prod build** (`PROD=1` after `next build`) — `next dev` 500s `/api/items` + `/api/snippets` with `base(...).toISOString is not a function` (pg.ts re-entrancy), so the home list never loads under dev. See [[project-ui-test-run-modes]] / [[feedback-local-devserver-flaky]].
