---
name: project-supabase-grants-regression
description: "Supabase CLI v2.106.0 stopped granting DML to PostgREST roles on a fresh stack — broke ALL UI CI with 'test-user-w0 not found'; fixed by GRANTs in seed.sql (landed on main in PR #90)."
metadata: 
  node_type: memory
  type: project
  originSessionId: f4c83eef-5cba-43f3-ad32-e167387eab16
---

**Symptom (PR #92, 2026-06-14):** the entire Playwright UI suite fails — local
AND CI — with `test-user-w0 not found — run supabase db reset`. It is NOT a
seed problem: seed.sql DID insert the users (it runs as `postgres`). The
fixtures' `users` lookup goes through PostgREST as **service_role**, which got
a 403 → empty array → "not found". Same 403 hits the app's
`createServiceClient` (every page 404s locally until fixed).

**Root cause:** a recent **Supabase CLI release (~2.10x)** no longer grants
`SELECT/INSERT/UPDATE/DELETE` on `public` tables to `anon/authenticated/
service_role` on a fresh `supabase start`. CI pulls it via
`supabase/setup-cli@v1` with **`version: latest`** (`.github/workflows/ci.yml`),
so UI CI silently broke — last green run was **2026-06-07**; every PR opened
after the regression shipped fails at the fixture's user lookup, regardless of
what the PR changed. Hosted Supabase still grants these by default, so prod is
unaffected; it's purely a local/CI parity gap.

**Fix (on main via PR #90 `04c7469`):** GRANTs at the top of
`supabase/seed.sql` (runs as postgres AFTER migrations on
`supabase start`/`db reset`, never on `db push`):
```sql
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all routines in schema public to anon, authenticated, service_role;
```
Verified from a clean `supabase db reset`: service_role REST reads succeed,
UI suite green. Alternative considered (not taken): pin setup-cli to a
known-good version — version-independent GRANTs are simpler and work everywhere.
(I independently hit + fixed this in PR #92 before discovering #90 already had
it; on rebase I dropped my duplicate seed.sql commit in favour of main's.)

**If you hit a 403 / "not found" on a fresh VM before pulling this:** the
manual unblock is the same two GRANTs via `supabase db query "…" --local`.

Relates to [[feedback-shared-supabase]], [[project-ui-tests-need-env-test]],
[[project-first-run-setup]].
