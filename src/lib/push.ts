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
  const subject = process.env.VAPID_SUBJECT || "mailto:notifications@reader.app";
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

/**
 * Push a notification to every browser the recipient has subscribed. `text` is
 * the full, pre-formatted message (see formatShareNotification) and becomes the
 * notification's title; `url` is where a tap should land. No-op when push isn't
 * configured or the recipient has no subscriptions. Never throws.
 */
export async function sendShareNotificationToUser(
  recipientUserId: string,
  text: string,
  url = "/shared"
): Promise<void> {
  const vapid = vapidConfig();
  if (!vapid) return;

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const subs = await getPushSubscriptionsByUserId(recipientUserId);
  if (!subs.length) return;

  const payload = JSON.stringify({ title: text, url });

  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload
        );
      } catch (err) {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        if (status === 404 || status === 410) {
          // The browser revoked / replaced this subscription — prune it so we
          // stop pushing to a dead endpoint.
          await deletePushSubscriptionByEndpoint(s.endpoint);
        } else {
          logger.error("push.send_failed", { status: status ?? null });
        }
      }
    })
  );
}
