import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createShare, getReceivedShares } from "@/lib/shares-db";
import { isValidEmail, type ShareItemType } from "@/lib/share-payload";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The recipient's "Shared with me" feed.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const shares = await getReceivedShares(session.user.id);
  return NextResponse.json({ shares });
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

  return NextResponse.json({
    ok: true,
    status: result.status,
    recipientName: result.recipientName,
  });
});
