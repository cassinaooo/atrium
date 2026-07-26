import { query, execute } from "./pg";
import { getUserId } from "./db";
import { logger } from "./logger";

// A stored push subscription (the columns we need to send to it).
export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// The browser's PushSubscription, JSON-serialized (PushSubscription.toJSON()).
export interface ClientPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

// Persist (or refresh) a browser's push subscription for the signed-in user.
// Keyed on the globally-unique endpoint, so re-subscribing the same browser
// upserts rather than duplicating; the row is re-pointed at the current user.
export async function savePushSubscription(
  googleId: string,
  sub: ClientPushSubscription
): Promise<void> {
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  try {
    await execute(
      `insert into push_subscriptions (user_id, endpoint, p256dh, auth)
       values ($1, $2, $3, $4)
       on conflict (endpoint) do update set
         user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth`,
      [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
    );
  } catch (error) {
    logger.error("db.save_push_subscription_failed", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// Every push endpoint registered for a user (by users.id, not google_id — the
// share-send path knows the recipient by their row id). Empty if none.
export async function getPushSubscriptionsByUserId(
  userId: string
): Promise<PushSubscriptionRow[]> {
  return query<PushSubscriptionRow>(
    `select endpoint, p256dh, auth from push_subscriptions where user_id = $1`,
    [userId]
  );
}

// Drop a subscription by endpoint — used ONLY by the server-side send path when
// the push service reports the endpoint gone (404/410). Unscoped by design: the
// endpoint is already proven dead, so there is no owner to scope to.
export async function deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
  try {
    await execute(`delete from push_subscriptions where endpoint = $1`, [endpoint]);
  } catch (error) {
    logger.error("db.delete_push_subscription_failed", { error: error instanceof Error ? error.message : String(error) });
  }
}

// Drop a subscription on an explicit user unsubscribe. Scoped to the caller so a
// user can only delete THEIR OWN subscription rows — without the `user_id`
// predicate any authenticated user could delete another user's subscription by
// its (leakable) endpoint, silently disabling the victim's notifications.
export async function deleteOwnPushSubscription(
  googleId: string,
  endpoint: string
): Promise<void> {
  const userId = await getUserId(googleId);
  if (!userId) return;
  try {
    await execute(
      `delete from push_subscriptions where endpoint = $1 and user_id = $2`,
      [endpoint, userId]
    );
  } catch (error) {
    logger.error("db.delete_push_subscription_failed", { error: error instanceof Error ? error.message : String(error) });
  }
}
