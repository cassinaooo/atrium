-- Per-user subscription / payment state for the Stripe billing lifecycle
-- (see docs/customer-journey.md). Analytics + gating read these; the
-- subscription TIER (demo/free/trial/full) is NOT stored -- it is DERIVED from
-- these primitives by one pure function used on both client and server, so it
-- can never drift out of sync with payment_status + the timers.
--
-- Backward-compatible (expand-only): every column is additive with a default or
-- nullable, so code deployed before this migration keeps inserting/selecting
-- unaffected. Applied to production AHEAD of the payments feature (migration-first).
--
--   payment_status        Stripe-lifecycle status. New signups start 'none' (no
--                         card); the app maps Stripe status -> this value
--                         (trialing->acquired, active->regular, past_due/unpaid->
--                         failure, canceled->unsubscribed). 'gift' == regular for
--                         access, separate for reporting.
--   first_engagement_at   when the user first crossed 2 min of non-sample
--                         listening -- anchors the demo->free 24h downgrade timer.
--   trial_ends_at         end of the free trial. Anchored to CARD-ADD
--                         (acquired_at + trial_duration), set by the app / Stripe.
--   trial_duration_days   per-user trial length; default 14 (2 weeks) for all.
--   stripe_customer_id    Stripe Customer id (one per user). Unique when present.
--   stripe_subscription_id  the user's active Stripe Subscription id.

alter table users
  add column if not exists payment_status text not null default 'none',
  add column if not exists first_engagement_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists trial_duration_days integer not null default 14,
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_subscription_id text;

-- Constrain payment_status to the known set (see the payment-status machine).
-- Idempotent + non-destructive: only ADDs the constraint when it's absent (no
-- drop, so the backward-compat guard passes and a re-run is a no-op).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'users_payment_status_check'
  ) then
    alter table users
      add constraint users_payment_status_check
      check (payment_status in ('none', 'acquired', 'regular', 'failure', 'unsubscribed', 'gift'));
  end if;
end
$$;

-- One Stripe customer per user (NULLs allowed -- most users have none yet).
create unique index if not exists users_stripe_customer_id_key
  on users (stripe_customer_id)
  where stripe_customer_id is not null;

-- Grandfather every user that EXISTS at migration time as 'gift' (full access,
-- reported separately). Runs once, ahead of the feature; genuinely-new users who
-- sign up after this get the 'none' default and enter the demo->trial->full flow.
update users set payment_status = 'gift' where payment_status = 'none';
