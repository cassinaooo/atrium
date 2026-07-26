-- Stripe webhook ordering guard (security review July 2026, finding #5).
--
-- applySubscriptionPatch was an unconditional last-write-wins UPDATE keyed on
-- stripe_customer_id, with no event dedup or ordering. Stripe does not guarantee
-- delivery order and retries on any non-2xx, so a legitimately redelivered or
-- out-of-order customer.subscription.deleted landing AFTER a newer .updated
-- could wrongly drop a paying user to free (or briefly re-grant access).
--
-- Record the created-time of the last Stripe event we applied so the webhook can
-- ignore any event whose `created` predates it. Not forgeable — the webhook
-- signature is still required; this only orders legitimate events.
--
-- Backward-compatible (expand): additive nullable column, no default needed.
-- NULL = never synced, treated as "older than any event" so the first event
-- for a customer always applies. Current prod code never reads or writes it, so
-- deploying the column ahead of the fix is a no-op.
alter table users
  add column if not exists last_stripe_event_at timestamptz;
