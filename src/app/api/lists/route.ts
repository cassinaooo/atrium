import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getLists, getArchivedLists, createList } from "@/lib/lists-db";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const status = new URL(req.url).searchParams.get("status");
  const lists =
    status === "archived"
      ? await getArchivedLists(session.user.id)
      : await getLists(session.user.id);

  return NextResponse.json({ lists });
});

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 20 list creations per minute per user (same budget as snippet saves).
  if (!rateLimit(`list:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json();
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 500) : "";
  if (!title) {
    return NextResponse.json({ error: "List name is empty" }, { status: 400 });
  }

  const list = await createList(session.user.id, title);
  return NextResponse.json({ list }, { status: 201 });
});
