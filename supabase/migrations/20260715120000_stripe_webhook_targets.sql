-- Preview webhook fan-out registry (see docs/customer-journey.md §Webhook routing).
--
-- Per-branch preview URLs are unstable AND behind Vercel deployment protection, and
-- a per-preview Stripe endpoint can't work (each endpoint has its own signing secret,
-- which can't match a preview's build-time STRIPE_WEBHOOK_SECRET). So ONE stable
-- sandbox Stripe endpoint points at a relay (a Supabase Edge Function) that forwards
-- the RAW body + original Stripe-Signature to every live preview registered here —
-- signatures still validate because every preview shares that one endpoint's secret.
--
-- Each preview self-registers on deploy (preview-deploy.yml upserts its bypass-
-- embedded alias URL + a TTL); the relay fans out only to rows with expires_at in the
-- future, so dead previews age out on their own. `url` carries the Vercel
-- protection-bypass query param so the relay can reach the protected preview.
--
-- Additive / expand-only. Internal table: RLS on with NO policies, so only the
-- service role (relay + CI) can touch it — never anon/authenticated app users.
create table if not exists stripe_webhook_targets (
  url text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists stripe_webhook_targets_expires_at
  on stripe_webhook_targets (expires_at);

alter table stripe_webhook_targets enable row level security;
