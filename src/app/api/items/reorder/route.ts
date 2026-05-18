import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateItem } from "@/lib/db";
import { between } from "@/lib/positions";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const isFiniteOrNull = (v: unknown): v is number | null | undefined =>
  v === null || v === undefined || (typeof v === "number" && isFinite(v));

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, prevPosition, nextPosition } = await req.json();

  if (typeof id !== "string" || !id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  if (!isFiniteOrNull(prevPosition) || !isFiniteOrNull(nextPosition)) {
    return NextResponse.json({ error: "Invalid position values" }, { status: 400 });
  }

  const newPosition = between(prevPosition ?? null, nextPosition ?? null);

  await updateItem(session.user.id, id, { position: newPosition });
  return NextResponse.json({ position: newPosition });
});
