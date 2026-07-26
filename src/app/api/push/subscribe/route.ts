import { NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  savePushSubscription,
  deleteOwnPushSubscription,
  type ClientPushSubscription,
} from "@/lib/push-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// A well-formed browser PushSubscription (JSON) has an endpoint + p256dh/auth keys.
function parseSubscription(body: unknown): ClientPushSubscription | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof b.endpoint !== "string" || !b.endpoint) return null;
  if (typeof b.keys?.p256dh !== "string" || typeof b.keys?.auth !== "string") return null;
  return { endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: b.keys.auth } };
}

// Register (or refresh) this browser's Web Push subscription for the signed-in
// user, so the server can notify them when a share arrives.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sub = parseSubscription(await req.json().catch(() => null));
  if (!sub) {
    return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
  }

  await savePushSubscription(session.user.id, sub);
  return NextResponse.json({ ok: true });
});

// Drop a subscription (e.g. the user revoked notification permission).
export const DELETE = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  if (!endpoint) {
    return NextResponse.json({ error: "Missing endpoint" }, { status: 400 });
  }

  await deleteOwnPushSubscription(session.user.id, endpoint);
  return NextResponse.json({ ok: true });
});
