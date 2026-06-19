-- ============================================================
-- alignment_ready: reactive push that a paragraph's forced-alignment landed.
-- ============================================================
-- The aligner (Cloud Run) inserts a row after writing {audio_key}.align.v{N}.json
-- to Storage. The reading view subscribes (Supabase Realtime) + does one initial
-- select, and refetches /api/snippets/[id]/align?seg=N when a matching row arrives
-- — so a cold paragraph's ~16 ms timestamps replace the estimate within seconds of
-- synthesis, without a page reload.
--
-- The row carries ONLY {snippet_id, seg, audio_key, aligner_version} — NO
-- transcript text. The alignment content (which contains the spoken text) is
-- delivered through the app's authenticated align route, never this table. So the
-- table is low-sensitivity metadata; it's still owner-scoped by RLS (defence in
-- depth), and the aligner writes it with the service key (bypasses RLS).
--
-- Append-only: a re-align (version bump / forced) just inserts another row, which
-- is another refetch nudge — harmless.

create table if not exists alignment_ready (
  id uuid primary key default uuid_generate_v4(),

  -- Which snippet + paragraph segment this alignment is for.
  snippet_id uuid not null references snippets(id) on delete cascade,
  seg int not null,

  -- The content-addressed audio key the alignment was produced for (sha256 of
  -- model+voice+format+spoken-text). Lets the client confirm the row matches the
  -- key it would compute before refetching.
  audio_key text not null,
  aligner_version int not null default 1,

  created_at timestamptz default now()
);

-- Client subscription filter + initial select are by snippet_id.
create index if not exists alignment_ready_snippet on alignment_ready (snippet_id);

-- Realtime: broadcast inserts via Postgres changes.
alter publication supabase_realtime add table alignment_ready;

-- Row Level Security: a user may only see rows for snippets they own. (The app
-- uses the service-role key and bypasses RLS, same posture as items/snippets;
-- the browser realtime subscription is scoped by this policy.)
alter table alignment_ready enable row level security;

create policy "alignment_ready_owner_select"
  on alignment_ready for select
  using (
    snippet_id in (
      select id from snippets
      where user_id = (
        select id from users
        where google_id = current_setting('app.google_id', true)
      )
    )
  );
