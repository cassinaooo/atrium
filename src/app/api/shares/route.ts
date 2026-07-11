import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createShare, getReceivedShares } from "@/lib/shares-db";
import { audioVersionForSnippet } from "@/lib/audio-cache";
import { isValidEmail, type ShareItemType, type SnippetPayload } from "@/lib/share-payload";
import { formatShareNotification } from "@/lib/share-notification";
import { sendShareNotificationToUser } from "@/lib/push";
import { captureServer } from "@/lib/telemetry-server";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The recipient's "Shared with me" feed. Snippet shares get a content-addressed
// audioVersion so the client can build an in-tab TTS URL (play before accept);
// it matches the sender's cache key, so playback is a cache hit.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const shares = await getReceivedShares(session.user.id);
  const withAudio = shares.map((s) =>
    s.item_type === "snippet"
      ? { ...s, audioVersion: audioVersionForSnippet(s.payload as SnippetPayload) }
      : s
  );
  return NextResponse.json({ shares: withAudio });
});

// Share an owned item/snippet with an email address. Always succeeds for a
// valid request, whether or not the recipient has an account yet (pending).
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 20 shares per minute per user
  if (!rateLimit(`share:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));

  const itemType = body.item_type;
  if (itemType !== "link" && itemType !== "snippet") {
    return NextResponse.json({ error: "Invalid item_type" }, { status: 400 });
  }
  const itemId = typeof body.item_id === "string" ? body.item_id : "";
  if (!itemId) {
    return NextResponse.json({ error: "Missing item_id" }, { status: 400 });
  }
  const recipientEmail =
    typeof body.recipient_email === "string" ? body.recipient_email : "";
  if (!isValidEmail(recipientEmail)) {
    return NextResponse.json({ error: "Invalid recipient email" }, { status: 400 });
  }

  const result = await createShare(session.user.id, {
    itemType: itemType as ShareItemType,
    itemId,
    recipientEmail,
  });

  if (!result.ok) {
    return NextResponse.json({ error: "Item not found" }, { status: 404 });
  }

  // Notify the recipient if the share landed in an existing account. A pending
  // share (recipient hasn't signed up) has nobody to push to yet — they'll see
  // it in their "Shared with me" tab when they claim it on sign-in. Push is
  // best-effort: a notification failure must never fail the share itself.
  if (result.status === "received" && result.recipientUserId) {
    // The recipient side of the growth loop, captured SERVER-side against the
    // recipient's (non-PII) id — signals the client can't emit (the recipient isn't
    // present) and that survive an ad-blocker. No email/title/text is sent.
    await captureServer(result.recipientUserId, "share.received", { itemType });
    try {
      const text = formatShareNotification({
        sender_name: result.senderName,
        item_type: itemType as ShareItemType,
        payload: { title: result.title },
      });
      const push = await sendShareNotificationToUser(result.recipientUserId, text);
      // Only when a push was actually attempted (recipient had a registered browser
      // and push is configured) — carries delivery counts, no message text.
      if (push) {
        await captureServer(result.recipientUserId, "push.sent", {
          itemType,
          attempted: push.attempted,
          delivered: push.delivered,
          failed: push.failed,
          pruned: push.pruned,
        });
      }
    } catch {
      /* swallow — push is best-effort */
    }
  }

  return NextResponse.json({
    ok: true,
    status: result.status,
    recipientName: result.recipientName,
  });
});
