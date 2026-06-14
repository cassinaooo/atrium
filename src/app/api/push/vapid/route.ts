import { NextResponse } from "next/server";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The public VAPID key the client needs to create a push subscription. It's
// public by design (it's the server-identity key, not a secret), so this is
// unauthenticated. Served at runtime rather than inlined at build time so the
// same build works with or without push configured (null → client no-ops).
export const GET = withLogging(async () => {
  return NextResponse.json({ publicKey: process.env.VAPID_PUBLIC_KEY ?? null });
});
