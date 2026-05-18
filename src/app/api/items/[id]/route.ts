import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateItem, deleteItem } from "@/lib/db";

export const runtime = "nodejs";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = await req.json();

  // Explicit field whitelist — never forward raw body to the DB
  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string") patch.title = body.title.slice(0, 500);
  if (typeof body.is_read === "boolean") patch.is_read = body.is_read;
  if (typeof body.position === "number" && isFinite(body.position)) {
    patch.position = body.position;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  await updateItem(session.user.id, id, patch);
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  await deleteItem(session.user.id, id);
  return NextResponse.json({ ok: true });
}
