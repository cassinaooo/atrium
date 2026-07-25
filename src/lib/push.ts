// Server-side Web Push sender (VAPID). Notifies a recipient's registered
// browsers when a share lands in their account. Best-effort by design: a push
// failure must NEVER break the share that triggered it, so every error is
// swallowed (and stale endpoints are pruned). Server-only — imports `web-push`
// (Node crypto); keep it out of any client/edge module.

import webpush from "web-push";
import {
  getPushSubscriptionsByUserId,
  deletePushSubscriptionByEndpoint,
} from "./push-db";
import { logger } from "./logger";

// VAPID keys come from the environment (Secret Manager → Vercel in prod; see
// terraform/env_vars.tf). Absent locally/in plain builds → push is a no-op.
function vapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:notifications@atriumreader.com";
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

/**
 * Push a notification to every browser the recipient has subscribed. `text` is
 * the full, pre-formatted message (see formatShareNotification) and becomes the
 * notification's title; `url` is where a tap should land. No-op when push isn't
 * configured or the recipient has no subscriptions. Never throws.
 */
// The delivery summary of a push attempt — returned so callers (product analytics)
// can record real delivery/failure counts. `null` when no push was attempted at all
// (push unconfigured, or the recipient has no registered browser).
export interface PushSendResult {
  attempted: number;
  delivered: number;
  pruned: number;
  failed: number;
}

export async function sendShareNotificationToUser(
  recipientUserId: string,
  text: string,
  url = "/inbox"
): Promise<PushSendResult | null> {
  const vapid = vapidConfig();
  if (!vapid) {
    // Push isn't configured (no/partial VAPID env). A LEGIBLE no-op, not a silent
    // one — this is what makes a missing-secret deploy diagnosable from the logs
    // (queryable as event:"push.skip" reason:"no_vapid_keys").
    logger.info("push.skip", { reason: "no_vapid_keys" });
    return null;
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const subs = await getPushSubscriptionsByUserId(recipientUserId);
  if (!subs.length) {
    // Recipient has an account but no registered browser — the case that drove
    // the prod incident (subscriptions never persisted client-side). Logged so
    // "shares delivered, notifications never arrive" is visible, not invisible.
    logger.info("push.skip", { reason: "no_subscription", recipientUserId });
    return null;
  }

  const payload = JSON.stringify({ title: text, url });
  logger.info("push.send_start", { recipientUserId, subscriptions: subs.length });

  let delivered = 0;
  let pruned = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload
        );
        delivered++;
      } catch (err) {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        if (status === 404 || status === 410) {
          // The browser revoked / replaced this subscription — prune it so we
          // stop pushing to a dead endpoint.
          pruned++;
          logger.info("push.pruned", { status, recipientUserId });
          await deletePushSubscriptionByEndpoint(s.endpoint);
        } else {
          // A genuine delivery failure (auth/VapidPkHashMismatch/network/5xx) —
          // the kind a key-pair mismatch produces. Surfaced as an error log.
          failed++;
          logger.error("push.send_failed", {
            status: status ?? null,
            recipientUserId,
            message: (err as { message?: string } | null)?.message ?? null,
          });
        }
      }
    })
  );

  logger.info("push.send_done", {
    recipientUserId,
    attempted: subs.length,
    delivered,
    pruned,
    failed,
  });

  return { attempted: subs.length, delivered, pruned, failed };
}
