-- Subscription period state (found in pairwise test J8): a scheduled
-- cancellation was invisible — payment_status stays 'regular' until the
-- period-end webhook and nothing recorded cancel_at_period_end, so Settings
-- couldn't distinguish "cancellation scheduled" from "still renewing" without
-- a live Stripe read on every view. The customer.subscription.* webhooks
-- already carry both fields; store them so the row is the single source.
--
-- Backward-compatible (expand): additive columns with defaults — current prod
-- code never reads or writes them. Backfill note: existing rows default to
-- false/null and self-heal on the next subscription.updated webhook; only
-- subscriptions cancelled BEFORE this deploys could show a stale false, and
-- the app treats false + a live read fallback as "renewing" (accepted).
alter table users
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists period_ends_at timestamptz;
