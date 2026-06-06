-- Local + CI seed data. Runs after migrations on `supabase start` / `supabase db
-- reset` (config: [db.seed] sql_paths = ["./seed.sql"]). It is NEVER run by
-- `supabase db push` (the prod migration path), so it can't touch production.
--
-- Seeds the DISABLE_AUTH stub user (google_id 'test-user') that the Playwright UI
-- tests reseed their items/snippets/shares under — previously a manual step
-- documented in AGENTS.md, now automatic for local dev and CI alike.
insert into users (google_id, email, name)
values ('test-user', 'test@test.com', 'Test')
on conflict (google_id) do nothing;
