-- ============================================================
-- Snippets: user-authored text clippings (paste / share-target).
-- ============================================================
-- Snippets are a separate consumption mode from the reading list
-- (articles to read) — they are short text clippings meant to be
-- listened to via TTS in a later worker. They live in their own
-- table rather than the `items` table so the schema stays honest
-- to each type.

create table if not exists snippets (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,

  -- Auto-suggested from the first line of the body; user-editable.
  title text not null default '' check (char_length(title) <= 500),

  -- CANONICAL content. Markdown is the single source of truth for
  -- both display and editing. Everything the user sees is derived
  -- from this column (rendered to sanitized HTML at view time).
  body_markdown text not null default '',

  -- IMMUTABLE ARCHIVE of the originally-pasted clipboard HTML, kept
  -- so the markdown can be re-derived later (conversion improvements,
  -- library swaps). NULL when the source was plain text (e.g. a PDF
  -- copy with no text/html flavor).
  --
  -- !! SECURITY / XSS FOOTGUN !!
  -- raw_html is UNTRUSTED and must NEVER be rendered into the DOM.
  -- Only `body_markdown` drives display. The "Raw HTML" tab in the
  -- viewer shows this column as escaped *text*, never as markup.
  raw_html text,

  -- Optional provenance — e.g. the URL that accompanied a shared
  -- selection. Display-only; never fetched.
  source_url text,

  -- Ordering within the snippets list: fractional index, lower =
  -- higher in the stack (same convention as items.position).
  position float not null default 0,

  -- Soft-delete / archive lifecycle, mirroring items.archival_status.
  archival_status text not null default 'active'
    check (archival_status in ('active', 'archived', 'deleted')),

  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

comment on column snippets.raw_html is
  'Immutable archive of pasted clipboard HTML. UNTRUSTED — never render into the DOM. Only body_markdown drives display.';
comment on column snippets.body_markdown is
  'Canonical content. Markdown is the single source of truth for display and edit.';

create index if not exists snippets_user_position on snippets (user_id, position);
create index if not exists snippets_user_status on snippets (user_id, archival_status);
create index if not exists snippets_updated_at on snippets (user_id, updated_at);

create trigger snippets_updated_at
  before update on snippets
  for each row execute procedure set_updated_at();

-- ============================================================
-- Share-target drafts: transient hand-off store.
-- ============================================================
-- The Web Share Target POST cannot pass an arbitrarily-large shared
-- selection through to the client editor via a redirect URL, so the
-- share handler stashes the shared content here and redirects to
-- /snippets/new?draft=<id>. The editor reads (and consumes) the draft
-- once. Rows are short-lived; consumed rows are deleted on read and a
-- best-effort age sweep removes abandoned ones.

create table if not exists snippet_drafts (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,
  title text,
  body_markdown text,
  raw_html text,
  source_url text,
  created_at timestamptz default now()
);

create index if not exists snippet_drafts_user on snippet_drafts (user_id, created_at);

-- ============================================================
-- Row Level Security (defence-in-depth — the app uses the service
-- role key and bypasses RLS, same as the items table. These policies
-- enforce per-user isolation if the app ever moves to user-scoped
-- clients.)
-- ============================================================

alter table snippets enable row level security;
alter table snippet_drafts enable row level security;

create policy "snippets_manage_own"
  on snippets for all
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

create policy "snippet_drafts_manage_own"
  on snippet_drafts for all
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
