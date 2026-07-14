import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { deleteAccount } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Permanently delete the signed-in user's account and all their personal data.
// Backs Settings → Account → Delete account, and the self-serve deletion right
// stated in the Privacy Policy. The client signs the user out after a 200 (the
// session JWT still references the now-deleted account until then).
//
// Returns an explicit 500 on failure rather than letting the error propagate:
// withLogging re-throws, and a partly-failed deletion must read as an error to
// the client, not a silent success.
export const DELETE = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!rateLimit(`account-delete:${session.user.id}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    await deleteAccount(session.user.id);
  } catch {
    return NextResponse.json({ error: "Deletion failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
});
