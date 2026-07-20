import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getPromoNotice } from "@/lib/attribution-server";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The pending "your promo code didn't apply" notice for the signed-in user, or
// null. Derived from the row (a code recorded at signup but not applied) — the
// client shows it once (localStorage-gated) after a signup on a dead code.
// Signed-out → null (no notice), never 401s: it's a passive read the home shell
// polls on load and must not error there.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ notice: null });
  const notice = await getPromoNotice(session.user.id);
  return NextResponse.json({ notice });
});
