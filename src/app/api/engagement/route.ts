import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { markFirstEngagement } from "@/lib/subscription-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// One-time engagement beacon. The client posts here the first time a reading
// session crosses 2 min of non-sample listening (alongside the `user.engaged`
// event). The server stamps first_engagement_at ONCE (idempotent), which anchors
// the demo→free 24h downgrade timer. Cheap + best-effort; a repeat call no-ops.
export const POST = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const stamped = await markFirstEngagement(session.user.id);
  return NextResponse.json({ ok: true, stamped });
});
