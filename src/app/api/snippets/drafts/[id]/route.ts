import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { consumeDraft } from "@/lib/snippets-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Single-use read of a share-target draft. The editor calls this on mount when
// it sees ?draft=<id>; the row is deleted as part of the read.
export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const draft = await consumeDraft(session.user.id, id);
  if (!draft) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ draft });
});
