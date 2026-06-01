-- ============================================================
-- Shares: user-to-user sharing of links and snippets via email.
-- ============================================================
-- A share is a one-time COPY handed from a sender to a recipient
-- identified by email. There is NO ongoing sync: the sender's later
-- edits or deletes never propagate. The shared content is snapshotted
-- into `payload` at share time.
--
-- Two recipient states share one table:
--   * The recipient already has an account  -> recipient_user_id is set,
--     status = 'received' (shows in their "Shared with me" tab).
--   * The recipient has not signed up yet    -> recipient_user_id is NULL,
--     status = 'pending'. When that email signs in, the share is claimed
--     (recipient_user_id filled in, status -> 'received'). See auth.ts.
--
-- Lifecycle (recipient-driven, from the "Shared with me" tab):
--   received  -- swipe left  --> accepted  (materialized into the
--                                            recipient's own items/snippets)
--   received  -- swipe right --> rejected  (dropped; sender unaffected)

create table if not exists shares (
  id uuid primary key default uuid_generate_v4(),

  -- Who shared it. Kept for sender-side visibility + provenance. Cascade so a
  -- deleted sender's outstanding shares go with them.
  sender_user_id uuid not null references users(id) on delete cascade,
  -- Snapshot of the sender's display name at share time, so the recipient's
  -- "Shared by …" attribution is stable even if the sender later renames.
  sender_name text,

  -- Recipient is addressed by email (lowercased). The account may not exist
  -- yet — recipient_user_id stays NULL until they sign up and the share is
  -- claimed.
  recipient_email text not null,
  recipient_user_id uuid references users(id) on delete cascade,

  item_type text not null check (item_type in ('link', 'snippet')),

  -- Full snapshot copy of the shared content (no live reference to the
  -- original row). Shape depends on item_type:
  --   link:    { title, url, cover_url, excerpt, content_html }
  --   snippet: { title, body_markdown, speech_text, raw_html, source_url }
  -- For snippets, body_markdown + speech_text are copied verbatim so the
  -- content-addressed TTS cache (sha256 of model+voice+spoken-text) hits the
  -- sender's already-generated audio — no regeneration on the recipient side.
  payload jsonb not null,

  status text not null default 'received'
    check (status in ('pending', 'received', 'accepted', 'rejected')),

  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- The recipient's "Shared with me" query: received shares for me.
create index if not exists shares_recipient_status
  on shares (recipient_user_id, status);
-- Claim-on-signup: find pending shares for an email with no account yet.
create index if not exists shares_pending_email
  on shares (recipient_email) where recipient_user_id is null;
-- Sender-side lookups.
create index if not exists shares_sender on shares (sender_user_id);

create trigger shares_updated_at
  before update on shares
  for each row execute procedure set_updated_at();

-- ============================================================
-- Row Level Security (defence-in-depth; the app uses the service-role key
-- and bypasses RLS, same posture as items/snippets). Policies enforce that
-- a recipient only sees/mutates shares addressed to them, and a sender can
-- read what they sent.
-- ============================================================

alter table shares enable row level security;

-- Recipient: full access to shares whose recipient_user_id resolves to them.
create policy "shares_recipient_manage"
  on shares for all
  using (
    recipient_user_id = (
      select id from users
      where google_id = current_setting('app.google_id', true)
    )
  )
  with check (
    recipient_user_id = (
      select id from users
      where google_id = current_setting('app.google_id', true)
    )
  );

-- Sender: read-only visibility into shares they created.
create policy "shares_sender_read"
  on shares for select
  using (
    sender_user_id = (
      select id from users
      where google_id = current_setting('app.google_id', true)
    )
  );
