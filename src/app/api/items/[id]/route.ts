import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateItem, deleteItem, getTopPosition, topCollectionPosition, type ArchivalStatus } from "@/lib/db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const PATCH = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const body = await req.json();

  // Explicit field whitelist — never forward raw body to the DB
  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string") patch.title = body.title.slice(0, 500);
  if (typeof body.is_read === "boolean") patch.is_read = body.is_read;
  if (typeof body.position === "number" && isFinite(body.position)) {
    patch.position = body.position;
  }
  const validStatuses: ArchivalStatus[] = ["active", "archived", "deleted"];
  if (validStatuses.includes(body.archival_status)) {
    patch.archival_status = body.archival_status as ArchivalStatus;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  // Restoring from the archive (status -> active) should drop the item at the
  // TOP of the active list — exactly where a freshly-saved link lands — rather
  // than wherever its stale pre-archive position would bury it. Reuse the same
  // getTopPosition mechanism; skip it if the caller set an explicit position.
  if (patch.archival_status === "active" && typeof patch.position !== "number") {
    patch.position = await getTopPosition(session.user.id);
    // Restore to the top of the merged Collection too (mirrors a new row's
    // default), not the stale pre-archive collection slot.
    patch.collection_position = topCollectionPosition();
  }

  logger.info("item.patch", { fields: Object.keys(patch) });
  await updateItem(session.user.id, id, patch);
  return NextResponse.json({ ok: true });
});

export const DELETE = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  await deleteItem(session.user.id, id);
  return NextResponse.json({ ok: true });
});

