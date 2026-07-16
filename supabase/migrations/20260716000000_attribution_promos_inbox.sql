-- Marketing attribution groundwork (expand phase — merged ahead of the feature PRs):
--   1. promos / promo_codes / referral_codes — N codes per promo; refs map to users.
--   2. users signup attribution (utm_*, ref, promo) + referred_by_id + per-user
--      demo_duration_days override (null = the default 24h post-engagement window).
--   3. short_id on shares/snippets/items (short shareable URLs) + shared_by_* sender
--      attribution on snippets/items (survives share acceptance).
--   4. archival_status gains 'inbox': a received share materializes as a real
--      recipient-owned row that lives in the Inbox until saved (-> 'active') or
--      dismissed (-> 'deleted').
-- All changes are backward-compatible: current prod code never writes 'inbox' rows and
-- filters by exact archival_status values everywhere it reads.
--
-- destructive-ok: the only DROPs are drop-and-recreate of the archival_status CHECK
-- constraints to WIDEN the allowed value list (adds 'inbox'). Widening a CHECK cannot
-- break the previous app version, so an app-only rollback stays safe.

-- 1) Promos: one promo, N codes. A promo can expire by timestamp and/or by a
--    redemption cap ("expires_at_count"); either bound null = unbounded.
create table if not exists promos (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- Demo window override in days, anchored to first engagement like the default
  -- 24h rule. null = keep the default window.
  demo_duration_days integer check (demo_duration_days > 0),
  -- Stripe trial length granted at card-add. 0 = no trial: adding a card charges
  -- immediately (checkout omits trial_period_days).
  trial_duration_days integer not null default 14 check (trial_duration_days >= 0),
  expires_at timestamptz,
  max_redemptions integer check (max_redemptions > 0),
  redeemed_count integer not null default 0,
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists promo_codes (
  code text primary key check (code = lower(code)),
  promo_id uuid not null references promos(id) on delete cascade,
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists promo_codes_promo on promo_codes (promo_id);

create table if not exists referral_codes (
  code text primary key check (code = lower(code)),
  user_id uuid not null references users(id) on delete cascade,
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists referral_codes_user on referral_codes (user_id);

-- Service-role only (no policies), same posture as stripe_webhook_targets.
alter table promos enable row level security;
alter table promo_codes enable row level security;
alter table referral_codes enable row level security;

-- 2) Users: first-touch signup attribution. Written once at provision time.
alter table users
  add column if not exists utm_source text,
  add column if not exists utm_medium text,
  add column if not exists utm_campaign text,
  add column if not exists utm_term text,
  add column if not exists utm_content text,
  add column if not exists signup_ref_code text,
  add column if not exists referred_by_id uuid references users(id) on delete set null,
  add column if not exists promo_code_used text,
  add column if not exists signup_promo_id uuid references promos(id) on delete set null,
  add column if not exists attributed_at timestamptz,
  add column if not exists demo_duration_days integer check (demo_duration_days > 0);

create index if not exists users_referred_by on users (referred_by_id);
create index if not exists users_signup_promo on users (signup_promo_id);

-- 3) Short ids (URL-friendly, unique) + sender attribution on materialized copies.
alter table shares add column if not exists short_id text;
create unique index if not exists shares_short_id on shares (short_id);

-- A received share materializes as a real recipient-owned row (archival_status
-- 'inbox'); these link the share to that row so accept/dismiss/deep-link
-- resolve it (item_type says which one is set).
alter table shares
  add column if not exists inbox_snippet_id uuid references snippets(id) on delete set null,
  add column if not exists inbox_item_id uuid references items(id) on delete set null;
create index if not exists shares_inbox_snippet on shares (inbox_snippet_id);
create index if not exists shares_inbox_item on shares (inbox_item_id);

alter table snippets
  add column if not exists short_id text,
  add column if not exists shared_by_user_id uuid references users(id) on delete set null,
  add column if not exists shared_by_name text;
create unique index if not exists snippets_short_id on snippets (short_id);

alter table items
  add column if not exists short_id text,
  add column if not exists shared_by_user_id uuid references users(id) on delete set null,
  add column if not exists shared_by_name text;
create unique index if not exists items_short_id on items (short_id);

-- Backfill short ids for existing rows so old content is short-linkable too. New rows
-- get a nanoid from the app; hex here is fine (alphabet consistency doesn't matter).
update shares   set short_id = lower(substr(md5(id::text || random()::text), 1, 7)) where short_id is null;
update snippets set short_id = lower(substr(md5(id::text || random()::text), 1, 7)) where short_id is null;
update items    set short_id = lower(substr(md5(id::text || random()::text), 1, 7)) where short_id is null;

-- 4) Widen archival_status to allow 'inbox' (items + snippets). The CHECKs were
--    created inline, so their names are the Postgres defaults — look them up and
--    recreate with the widened list. Idempotent: skips once the constraint already
--    allows 'inbox'.
do $$
declare
  tbl text;
  con text;
begin
  foreach tbl in array array['items', 'snippets'] loop
    select conname into con
      from pg_constraint
      where conrelid = tbl::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) like '%archival_status%'
        and pg_get_constraintdef(oid) not like '%inbox%';
    if con is not null then
      execute format('alter table %I drop constraint %I', tbl, con);
      execute format(
        'alter table %I add constraint %I check (archival_status in (''active'', ''archived'', ''deleted'', ''inbox''))',
        tbl, tbl || '_archival_status_check'
      );
    end if;
  end loop;
end $$;
