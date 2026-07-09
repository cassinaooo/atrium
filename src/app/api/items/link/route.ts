import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";
import { saveLink, SaveContentError } from "@/lib/save-content";

export const runtime = "nodejs";

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 10 saves per minute per user
  if (!rateLimit(`link:${session.user.id}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));

  // saveLink is the shared save path (also used by the MCP connector): it
  // SSRF-validates, fetches page metadata (5 s cap), and creates the link item.
  try {
    const item = await saveLink(session.user.id, { url: body?.url });
    return NextResponse.json({ item }, { status: 201 });
  } catch (e) {
    if (e instanceof SaveContentError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e; // unexpected — withLogging logs + 500s
  }
});
