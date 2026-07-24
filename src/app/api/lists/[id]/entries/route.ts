import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { addToList, removeFromList } from "@/lib/lists-db";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const isChildKind = (v: unknown): v is "article" | "passage" =>
  v === "article" || v === "passage";

export const POST = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: listId } = await ctx!.params!;
  const body = await req.json();
  if (!isChildKind(body.type) || typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "Invalid entry" }, { status: 400 });
  }

  try {
    await addToList(session.user.id, listId, body.type, body.id);
  } catch (error) {
    if (error instanceof Error && error.message === "List not found") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw error;
  }
  return NextResponse.json({ ok: true });
});

// Removal is child-centric (the row knows its list), but lives under the list
// route for symmetry with add. Params ride the query string (DELETE body
// support is inconsistent across clients).
export const DELETE = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const type = params.get("type");
  const id = params.get("id");
  if (!isChildKind(type) || !id) {
    return NextResponse.json({ error: "Invalid entry" }, { status: 400 });
  }

  await removeFromList(session.user.id, type, id);
  return NextResponse.json({ ok: true });
});
