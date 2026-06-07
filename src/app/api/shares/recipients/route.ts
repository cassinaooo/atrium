import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getRecentRecipients } from "@/lib/shares-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The share sheet's quick-pick row: the signed-in user's most-recent distinct
// share recipients (name + avatar), newest first. Scoped to the session user.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const recipients = await getRecentRecipients(session.user.id);
  return NextResponse.json({ recipients });
});
