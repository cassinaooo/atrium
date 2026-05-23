import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getItems } from "@/lib/db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const items = await getItems(session.user.id);
  return NextResponse.json({ items });
});
