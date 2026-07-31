import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createLinkShare, getOrCreateReferralCode } from "@/lib/shares-db";
import { buildCopyLinkUrl } from "@/lib/copy-link";
import type { ShareItemType } from "@/lib/share-payload";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

// Copy link: mint (or reuse) the claimable link-share template for an owned
// row and return the exact URL the client puts on the clipboard — the apex
// short link carrying the sharer's referral code (lazily minted), so signups
// the link drives attribute to them via the existing pipeline.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Same budget as sending shares: 20 per minute per user.
  if (!rateLimit(`share-link:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const itemType = body.item_type;
  if (itemType !== "link" && itemType !== "snippet" && itemType !== "list") {
    return NextResponse.json({ error: "Invalid item_type" }, { status: 400 });
  }
  const itemId = typeof body.item_id === "string" ? body.item_id : "";
  if (!itemId) {
    return NextResponse.json({ error: "Missing item_id" }, { status: 400 });
  }

  const result = await createLinkShare(session.user.id, {
    itemType: itemType as ShareItemType,
    itemId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: "Item not found" }, { status: 404 });
  }

  // The ref is best-effort: a mint failure still yields a working link — it
  // just doesn't attribute. Never fail the copy over attribution.
  let refCode: string | null = null;
  try {
    refCode = await getOrCreateReferralCode(session.user.id);
  } catch (error) {
    logger.warn("share.link_ref_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return NextResponse.json({ url: buildCopyLinkUrl(result.shortId, refCode) });
});
