import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getItems, getItemsSince } from "@/lib/db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const since = searchParams.get("since");

  // Validate `since` is a parseable ISO timestamp before forwarding to the DB
  if (since !== null && isNaN(Date.parse(since))) {
    return NextResponse.json({ error: "Invalid since parameter" }, { status: 400 });
  }

  const items = since
    ? await getItemsSince(session.user.id, since)
    : await getItems(session.user.id);

  return NextResponse.json({ items });
});
