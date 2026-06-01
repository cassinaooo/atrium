import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateSnippet } from "@/lib/snippets-db";
import { between } from "@/lib/positions";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const isFiniteOrNull = (v: unknown): v is number | null | undefined =>
  v === null || v === undefined || (typeof v === "number" && isFinite(v));

// Reorder a snippet within the active list — same fractional-index scheme as
// items (/api/items/reorder). Positions bracket the drop slot; the new value is
// the midpoint.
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
  await updateSnippet(session.user.id, id, { position: newPosition });
  return NextResponse.json({ position: newPosition });
});
