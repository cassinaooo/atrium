import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { acceptShare, rejectShare, shareIdForInboxRow } from "@/lib/shares-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Save/Dismiss an inbox row from the PASSAGE SCREEN, which knows the row it's
// rendering (a snippet/item with archival_status 'inbox') but not the share.
// Resolves row → share (recipient-scoped) and drives the same lifecycle as the
// Inbox tab's card menu (accept = row to Collection top, dismiss = soft-delete).
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const kind = body.kind === "link" ? "link" : body.kind === "snippet" ? "snippet" : null;
  const rowId = typeof body.id === "string" ? body.id : "";
  const action = body.action;
  if (!kind || !rowId || (action !== "save" && action !== "dismiss")) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const shareId = await shareIdForInboxRow(session.user.id, kind, rowId);
  if (!shareId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (action === "save") {
    const result = await acceptShare(session.user.id, shareId);
    if (!result) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  const ok = await rejectShare(session.user.id, shareId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
