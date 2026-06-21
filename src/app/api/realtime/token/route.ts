import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { mintRealtimeToken } from "@/lib/realtime-token";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Mints a short-lived Supabase JWT for the signed-in user so the BROWSER's Realtime
// connection can pass the owner-scoped RLS on alignment_ready and receive the
// streaming per-sentence alignment deltas live (the app authenticates with NextAuth,
// not Supabase Auth — see src/lib/realtime-token.ts / the alignment_ready_jwt RLS).
//   200 → { token }            when a JWT secret is configured.
//   204 → (no body)            when it isn't (feature not bootstrapped) — the client
//                              stays on the reliable poll, no realtime. Never blocks.
export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const token = await mintRealtimeToken(session.user.id);
  if (!token) {
    logger.info("realtime.token_unavailable", { reason: "no_jwt_secret" });
    return new NextResponse(null, { status: 204 });
  }
  // Per-user, short-lived — never cache.
  return NextResponse.json({ token }, { headers: { "Cache-Control": "private, no-store" } });
});
