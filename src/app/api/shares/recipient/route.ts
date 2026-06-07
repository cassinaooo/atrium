import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { lookupRecipient } from "@/lib/shares-db";
import { isValidEmail } from "@/lib/share-payload";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Confirmation-step lookup: does this email map to an account, and if so, what
// display name to show ("Share with [Name]?"). A miss is not an error — the
// caller renders the "hasn't joined yet" copy instead.
export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Throttle to limit account-enumeration via this endpoint.
  if (!rateLimit(`share-lookup:${session.user.id}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const email = new URL(req.url).searchParams.get("email") ?? "";
  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  const { exists, name, avatarUrl } = await lookupRecipient(email);
  return NextResponse.json({ exists, name, avatarUrl });
});
