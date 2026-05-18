import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateItem } from "@/lib/db";
import { between } from "@/lib/positions";

export const runtime = "nodejs";

// Receives { id, prevPosition, nextPosition } and computes the new fractional position
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, prevPosition, nextPosition } = await req.json();
  const newPosition = between(
    prevPosition ?? null,
    nextPosition ?? null
  );

  await updateItem(session.user.id, id, { position: newPosition });
  return NextResponse.json({ position: newPosition });
}
