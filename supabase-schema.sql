-- Run this in Supabase SQL editor to initialize your database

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
  title text not null,
  url text,             -- original URL for links
  cover_url text,       -- og:image
  excerpt text,         -- first ~200 chars of clean text

  -- Content (links)
  content_html text,

  -- Content (files)
  file_path text,       -- path in Supabase Storage bucket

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

-- Storage bucket for PDFs and EPUBs
-- Run this in Supabase dashboard → Storage → New bucket: "reader-files", private
-- Then add these policies in Storage → Policies:

-- Policy: users can upload their own files
-- create policy "Users upload own files"
--   on storage.objects for insert
--   with check (auth.uid()::text = (storage.foldername(name))[1]);

-- Policy: users can read their own files
-- create policy "Users read own files"
--   on storage.objects for select
--   using (auth.uid()::text = (storage.foldername(name))[1]);

-- Policy: users can delete their own files
-- create policy "Users delete own files"
--   on storage.objects for delete
--   using (auth.uid()::text = (storage.foldername(name))[1]);

-- Row Level Security
alter table users enable row level security;
alter table items enable row level security;

-- Items: users can only see/modify their own
create policy "Users manage own items"
  on items for all
  using (user_id = (select id from users where google_id = current_setting('app.google_id', true)))
  with check (user_id = (select id from users where google_id = current_setting('app.google_id', true)));
