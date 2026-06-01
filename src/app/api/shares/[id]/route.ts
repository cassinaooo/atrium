import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { acceptShare, rejectShare } from "@/lib/shares-db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Recipient-driven lifecycle from the "Shared with me" tab:
//   { action: "accept" } -> materialize into the recipient's own library
//   { action: "reject" } -> drop the share (sender's original untouched)
export const PATCH = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const body = await req.json().catch(() => ({}));
  const action = body.action;

  if (action === "accept") {
    const result = await acceptShare(session.user.id, id);
    if (!result) {
      return NextResponse.json({ error: "Share not found" }, { status: 404 });
    }
    logger.info("share.accept", { item_type: result.itemType });
    return NextResponse.json({ ok: true, item_type: result.itemType });
  }

  if (action === "reject") {
    const ok = await rejectShare(session.user.id, id);
    if (!ok) {
      return NextResponse.json({ error: "Share not found" }, { status: 404 });
    }
    logger.info("share.reject", {});
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
});
