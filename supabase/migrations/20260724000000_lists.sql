-- ============================================================
-- Lists: a third Collection row type that GROUPS existing
-- Articles (items) and Passages (snippets).
-- ============================================================
-- A list is a user-owned named group. Membership is a single nullable
-- `list_id` FK on both child tables — the schema itself enforces the
-- product rule that an Article/Passage belongs to AT MOST one list.
-- Children with a non-null list_id are excluded from the Collection and
-- Archive queries (only the parent list row shows there); the list detail
-- screen orders its children by the existing `collection_position` column,
-- which is unused while a row is inside a list.
--
-- Expand-only (backward-compatible): old app code never reads the new
-- table/columns, and every added column is nullable or defaulted. The one
-- DROP below is a drop-and-recreate of an inline CHECK, widened.
-- destructive-ok: the only DROP is drop-and-recreate of the shares.item_type
-- CHECK to allow 'list' (widening; no data touched).

create table if not exists lists (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,

  -- The list's name (analogous to a Passage title). User-editable.
  title text not null default '' check (char_length(title) <= 500),

  -- Per-type fractional order (kept for parity with items/snippets;
  -- the merged Collection sorts by collection_position).
  position float not null default 0,

  -- Ordering key in the merged Collection, same convention as
  -- items/snippets: smaller = top, default drops new lists at the top.
  collection_position double precision default -extract(epoch from now()),

  -- Same lifecycle as items/snippets, including the materialized-share
  -- 'inbox' state (a received list share shows ONE list card in the Inbox).
  archival_status text not null default 'active'
    check (archival_status in ('active', 'archived', 'deleted', 'inbox')),

  -- URL-friendly public id (share deep links), mirroring items/snippets.
  short_id text,

  -- Sender attribution when this list was received via a share.
  shared_by_user_id uuid references users(id) on delete set null,
  shared_by_name text,

  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create unique index if not exists lists_short_id on lists (short_id);
create index if not exists lists_user_status on lists (user_id, archival_status);
create index if not exists lists_user_position on lists (user_id, position);
create index if not exists lists_updated_at on lists (user_id, updated_at);

create trigger lists_updated_at
  before update on lists
  for each row execute procedure set_updated_at();

-- Membership FK. ON DELETE SET NULL is a safety net only — the app deletes
-- lists through a transaction that first releases or soft-deletes children.
alter table items    add column if not exists list_id uuid references lists(id) on delete set null;
alter table snippets add column if not exists list_id uuid references lists(id) on delete set null;
create index if not exists items_list on items (list_id);
create index if not exists snippets_list on snippets (list_id);

-- Shares: a whole list can be shared. The payload snapshots the list title
-- plus every child's payload; the received share materializes as ONE inbox
-- list row (inbox_list_id) whose children carry archival_status 'inbox'.
do $$
declare
  con text;
begin
  select conname into con
    from pg_constraint
    where conrelid = 'shares'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%item_type%'
      and pg_get_constraintdef(oid) not like '%list%';
  if con is not null then
    execute format('alter table shares drop constraint %I', con);
    alter table shares
      add constraint shares_item_type_check
      check (item_type in ('link', 'snippet', 'list'));
  end if;
end $$;

alter table shares add column if not exists inbox_list_id uuid references lists(id) on delete set null;
create index if not exists shares_inbox_list on shares (inbox_list_id);

-- RLS parity with items/snippets (defence-in-depth; the app's direct-pg
-- connection is the postgres owner and bypasses RLS).
alter table lists enable row level security;

create policy "lists_manage_own"
  on lists for all
  using (
    user_id = (
      select id from users
      where google_id = current_setting('app.google_id', true)
    )
  )
  with check (
    user_id = (
      select id from users
      where google_id = current_setting('app.google_id', true)
    )
  );
