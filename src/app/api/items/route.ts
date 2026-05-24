import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getItems, getArchivedItems } from "@/lib/db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const status = new URL(req.url).searchParams.get("status");
  const items = status === "archived"
    ? await getArchivedItems(session.user.id)
    : await getItems(session.user.id);

  return NextResponse.json({ items });
});
