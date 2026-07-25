---
name: project-ui-tests-need-env-test
description: Playwright UI tests read .env.test (not .env.local); on an isolated /start-supabase stack a missing .env.test causes "TypeError: fetch failed" on every DB test.
metadata:
  node_type: memory
  type: project
---

The Playwright UI fixtures (`tests/integration/ui/_fixtures.ts`) build the
test-runner's Supabase client from **`.env.test`** — `NEXT_PUBLIC_SUPABASE_URL`
+ `SUPABASE_SECRET_KEY` — and **fall back to `http://127.0.0.1:54321`** when
they're unset. `next dev` only reads `.env.local`, so that file is NOT enough
for the test process.

**Symptom:** running the UI suite on a fresh clone with an isolated
`/start-supabase` stack gives `TypeError: fetch failed` on every DB-touching
test (13 pass / 56 fail pattern). Cause: the stack binds a **hashed non-54321
port** (e.g. api:54391), but with no `.env.test` the runner talks to the dead
default `:54321`.

**How to apply:** as of **PR #84** `/start-supabase` **writes both `.env.local`
and `.env.test`** itself (merging only the Supabase keys, preserving
`AUTH_SECRET`/OAuth/etc.), so on a current clone the UI suite is turnkey right
after the skill — no manual step. On an OLDER clone without that fix, create
them by hand from the printed export block:
`grep '^export ' <skill-output> | sed 's/^export //' > .env.local && cp .env.local .env.test`
(or `eval $(.claude/skills/start-supabase/scripts/start-supabase.sh)`). Either
way, sanity-check with a REST ping:
`fetch($NEXT_PUBLIC_SUPABASE_URL/rest/v1/, {headers:{apikey:$SUPABASE_SECRET_KEY}})`
→ 200.

Relates to [[feedback-shared-supabase]], [[project-first-run-setup]].
