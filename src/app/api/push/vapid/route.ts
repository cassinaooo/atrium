import { NextResponse } from "next/server";
import { withLogging } from "@/lib/with-logging";
import { isValidVapidPublicKey } from "@/lib/push-platform";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

// The public VAPID key the client needs to create a push subscription. It's
// public by design (it's the server-identity key, not a secret), so this is
// unauthenticated. Served at runtime rather than inlined at build time so the
// same build works with or without push configured (null → client no-ops).
export const GET = withLogging(async () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY ?? null;
  // Guard against the exact failure that broke prod push: the env var set to a
  // PLACEHOLDER ("<PUBLIC_KEY>") or otherwise malformed value. A present-but-bad
  // key would let the client past its null-check and then throw downstream. Log
  // it loudly here (Vercel logs) so a misconfigured deploy is obvious, and serve
  // null so the client cleanly no-ops instead of failing silently.
  if (publicKey && !isValidVapidPublicKey(publicKey)) {
    logger.error("push.vapid_key_invalid", { length: publicKey.length });
    return NextResponse.json({ publicKey: null });
  }
  return NextResponse.json({ publicKey });
});
