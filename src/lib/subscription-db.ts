// Direct-Postgres access for the subscription/payment primitives (mirrors the
// other data modules on src/lib/pg.ts). The subscription TIER is never stored —
// callers read these primitives and derive it with deriveSubscription().
import { queryOne, execute } from "./pg";
import type { PaymentStatus, SubscriptionPrimitives } from "./subscription";
import type { SubscriptionDbPatch } from "./stripe-status";

export interface SubscriptionRow extends SubscriptionPrimitives {
  google_id: string;
  trial_duration_days: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  // Period state kept fresh by the subscription webhooks (migration
  // 20260720000000): scheduled-cancellation flag + end of the current billing
  // period. period_ends_at NULL = never synced (pre-migration sub) or no sub.
  cancel_at_period_end: boolean;
  period_ends_at: string | null;
}

const COLUMNS =
  "google_id, payment_status, first_engagement_at, trial_ends_at, trial_duration_days, demo_duration_days, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, period_ends_at";

/** Read the subscription primitives for a user (by google_id = session.user.id). */
export async function getSubscription(googleId: string): Promise<SubscriptionRow | null> {
  return queryOne<SubscriptionRow>(`select ${COLUMNS} from users where google_id = $1`, [googleId]);
}

/** Look up the row by Stripe customer id (the webhook's only handle on the user). */
export async function getSubscriptionByStripeCustomer(customerId: string): Promise<SubscriptionRow | null> {
  return queryOne<SubscriptionRow>(`select ${COLUMNS} from users where stripe_customer_id = $1`, [customerId]);
}

/** Attach the Stripe customer id to a user (at checkout start), so later webhooks
 *  can find them. Idempotent — re-setting the same id is a no-op update. */
export async function setStripeCustomerId(googleId: string, customerId: string): Promise<void> {
  await execute(`update users set stripe_customer_id = $1 where google_id = $2`, [customerId, googleId]);
}

/** Apply a subscription webhook patch, keyed on stripe_customer_id.
 *
 *  `eventCreatedAtSec` is the Stripe event's `created` time (unix seconds). The
 *  UPDATE only lands when the event is at least as new as the last one applied to
 *  the row (`last_stripe_event_at`), so an out-of-order/redelivered event can't
 *  overwrite newer state (e.g. a retried `deleted` clobbering a live `active`).
 *  Stripe does not guarantee ordering and retries on non-2xx.
 *
 *  Returns the affected user's google_id + PREVIOUS payment_status (so the caller
 *  fires analytics only on a real transition) and `applied` (false = the event
 *  was stale and ignored), or null if no user matches the customer id (a foreign /
 *  cross-delivered sandbox event — safely ignored). */
export async function applySubscriptionPatch(
  patch: SubscriptionDbPatch,
  eventCreatedAtSec: number
): Promise<{ googleId: string; previous: PaymentStatus; next: PaymentStatus; applied: boolean } | null> {
  const row = await queryOne<{ google_id: string; previous: PaymentStatus; applied: boolean }>(
    `with prev as (
       select google_id, payment_status as previous, last_stripe_event_at
         from users where stripe_customer_id = $4
     ),
     upd as (
       update users u
          set payment_status = $1,
              trial_ends_at = $2,
              stripe_subscription_id = $3,
              cancel_at_period_end = $5,
              period_ends_at = $6,
              last_stripe_event_at = to_timestamp($7)
         from prev
        where u.stripe_customer_id = $4
          and (prev.last_stripe_event_at is null
               or prev.last_stripe_event_at <= to_timestamp($7))
       returning u.google_id
     )
     select prev.google_id, prev.previous, (select count(*) from upd) > 0 as applied
       from prev`,
    [
      patch.payment_status,
      patch.trial_ends_at,
      patch.stripe_subscription_id,
      patch.stripe_customer_id,
      patch.cancel_at_period_end,
      patch.period_ends_at,
      eventCreatedAtSec,
    ]
  );
  if (!row) return null;
  return {
    googleId: row.google_id,
    previous: row.previous,
    next: patch.payment_status,
    applied: row.applied,
  };
}

/** Stamp the first-engagement time (drives the demo->free 24h timer) exactly once.
 *  Idempotent: the WHERE guard means a second call returns false without touching
 *  the row. Returns whether THIS call set it (so the caller fires user.engaged /
 *  the demo timer once). */
export async function markFirstEngagement(googleId: string): Promise<boolean> {
  const n = await execute(
    `update users set first_engagement_at = now()
      where google_id = $1 and first_engagement_at is null`,
    [googleId]
  );
  return n > 0;
}
