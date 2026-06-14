-- Local + CI seed data. Runs after migrations on `supabase start` / `supabase db
-- reset` (config: [db.seed] sql_paths = ["./seed.sql"]). It is NEVER run by
-- `supabase db push` (the prod migration path), so it can't touch production.
--
-- API-role grants on the public schema. Hosted Supabase pre-grants the API
-- roles (anon / authenticated / service_role) on public tables via managed
-- default privileges; older local CLI images did the same, but a newer image
-- (CLI v2.106.0) stopped, so a fresh stack left service_role with no privileges
-- and EVERY REST call 500'd with "permission denied for table" (42501) — which
-- surfaced in CI as "test-user-wN not found" (the fixtures' users lookup failed).
-- Re-grant them here (local/CI only; prod keeps its managed grants). RLS still
-- guards anon/authenticated; service_role bypasses RLS as before.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all routines in schema public to anon, authenticated, service_role;
--
-- Seeds the DISABLE_AUTH stub user (google_id 'test-user') that the Playwright UI
-- tests reseed their items/snippets/shares under — previously a manual step
-- documented in AGENTS.md, now automatic for local dev and CI alike.

-- Grant the PostgREST roles DML on the public schema. A recent Supabase CLI
-- release (~2.10x, pulled via `supabase/setup-cli@v1` with `version: latest`)
-- stopped granting these on a fresh `supabase start`, so the fixtures' user
-- lookup (and the app's service_role client) got a 403 → empty result →
-- "test-user-w0 not found" across the ENTIRE UI suite, local and CI. Hosted
-- Supabase still grants these, so prod is unaffected — it's a local/CI parity
-- gap. seed.sql runs as postgres after migrations (never on `db push`), so this
-- is the safe place to restore them; the GRANTs are idempotent.
grant select, insert, update, delete on all tables in schema public
  to anon, authenticated, service_role;
grant usage, select on all sequences in schema public
  to anon, authenticated, service_role;

insert into users (google_id, email, name)
values ('test-user', 'test@test.com', 'Test')
on conflict (google_id) do nothing;

-- Per-worker isolated users for PARALLEL Playwright (see tests/.../_fixtures.ts and
-- src/auth.ts). The `test-worker` cookie picks test-user-w<N>; each worker owns its
-- own rows, so the suite runs fully parallel with no delete-all collisions. 16 covers
-- any plausible worker count on this VM.
insert into users (google_id, email, name)
select 'test-user-w' || g, 'test-user-w' || g || '@test.com', 'Test W' || g
from generate_series(0, 15) as g
on conflict (google_id) do nothing;
