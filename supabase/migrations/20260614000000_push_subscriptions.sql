-- ============================================================
-- Push subscriptions: Web Push (VAPID) endpoints per user.
-- ============================================================
-- When a user grants notification permission, the client subscribes via the
-- browser PushManager and POSTs the resulting subscription here. The server
-- sends a Web Push to every stored endpoint for a recipient when a share lands
-- 'received' (see src/lib/push.ts). A user can have several rows (one per
-- device/browser). `endpoint` is globally unique — re-subscribing upserts.

create table if not exists push_subscriptions (
  id uuid primary key default uuid_generate_v4(),

  -- Owner of this subscription. Cascade so a deleted user's endpoints go too.
  user_id uuid not null references users(id) on delete cascade,

  -- The push service URL the browser handed us (unique per device/browser).
  endpoint text not null unique,
  -- The subscription's public key + auth secret (from PushSubscription.keys),
  -- needed to encrypt the payload for this endpoint.
  p256dh text not null,
  auth text not null,

  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Send-time lookup: all endpoints for a recipient.
create index if not exists push_subscriptions_user on push_subscriptions (user_id);

create trigger push_subscriptions_updated_at
  before update on push_subscriptions
  for each row execute procedure set_updated_at();

-- Row Level Security (defence-in-depth; the app uses the service-role key and
-- bypasses RLS, same posture as items/snippets/shares). A user may only manage
-- their own subscriptions.
alter table push_subscriptions enable row level security;

create policy "push_subscriptions_owner_manage"
  on push_subscriptions for all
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
