-- Run this in the Supabase SQL editor to initialise a remote project.
-- For local development, use `supabase db reset` instead — it applies
-- supabase/migrations/ automatically.

create extension if not exists "uuid-ossp";

-- Users table (populated by NextAuth via service role)
create table if not exists users (
  id uuid primary key default uuid_generate_v4(),
  google_id text unique not null,
  email text not null,
  name text,
  avatar_url text,
  created_at timestamptz default now()
);

-- Reading items
create table if not exists items (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,
  type text not null check (type in ('link', 'pdf', 'epub')),

  -- Metadata
  title text not null check (char_length(title) <= 500),
  url text,
  cover_url text,
  excerpt text,

  -- Content (links — sanitized by DOMPurify at save time)
  content_html text,

  -- Content (files)
  file_path text,

  -- Ordering: fractional index, lower = higher in stack
  position float not null default 0,

  is_read boolean not null default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists items_user_position on items (user_id, position);
create index if not exists items_updated_at on items (user_id, updated_at);

-- Auto-update updated_at
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger items_updated_at
  before update on items
  for each row execute procedure set_updated_at();

-- ============================================================
-- Storage bucket for PDFs and EPUBs
-- ============================================================
-- Create in Supabase dashboard → Storage → New bucket:
--   Name: reader-files
--   Public: NO (private bucket)
-- Then run the storage policies below.

-- ============================================================
-- Row Level Security
-- ============================================================
-- NOTE: The application currently uses the service-role key for all DB
-- operations, which bypasses RLS entirely. RLS policies below serve as a
-- defence-in-depth layer and are designed to work correctly if the app is
-- ever migrated to use Supabase Auth + anon/user-scoped clients.
-- ============================================================

alter table users enable row level security;
alter table items enable row level security;

-- Users: each user can read and update only their own row
create policy "users_read_own"
  on users for select
  using (google_id = current_setting('app.google_id', true));

create policy "users_update_own"
  on users for update
  using (google_id = current_setting('app.google_id', true));

-- Items: users can only see and modify their own items
create policy "items_manage_own"
  on items for all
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

-- ============================================================
-- Storage policies for reader-files bucket
-- Run these after creating the bucket in the dashboard.
-- ============================================================

-- Users can upload files only into their own folder ({user_id}/...)
create policy "storage_upload_own"
  on storage.objects for insert
  with check (
    bucket_id = 'reader-files'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can read only their own files
create policy "storage_read_own"
  on storage.objects for select
  using (
    bucket_id = 'reader-files'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can delete only their own files
create policy "storage_delete_own"
  on storage.objects for delete
  using (
    bucket_id = 'reader-files'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
