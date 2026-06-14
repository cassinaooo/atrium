import { createServiceClient } from "./supabase";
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
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { error } = await db
    .from("push_subscriptions")
    .upsert(
      {
        user_id: userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      },
      { onConflict: "endpoint" }
    );

  if (error) {
    logger.error("db.save_push_subscription_failed", { error: error.message });
    throw error;
  }
}

// Every push endpoint registered for a user (by users.id, not google_id — the
// share-send path knows the recipient by their row id). Empty if none.
export async function getPushSubscriptionsByUserId(
  userId: string
): Promise<PushSubscriptionRow[]> {
  const db = createServiceClient();
  const { data } = await db
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .eq("user_id", userId);
  return (data as PushSubscriptionRow[]) ?? [];
}

// Drop a subscription by endpoint — on explicit unsubscribe, or when the push
// service reports it gone (404/410) during a send.
export async function deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
  if (error) {
    logger.error("db.delete_push_subscription_failed", { error: error.message });
  }
}
