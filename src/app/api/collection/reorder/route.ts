import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { updateItem } from "@/lib/db";
import { updateSnippet } from "@/lib/snippets-db";
import { updateList } from "@/lib/lists-db";
import { between } from "@/lib/positions";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const isFiniteOrNull = (v: unknown): v is number | null | undefined =>
  v === null || v === undefined || (typeof v === "number" && isFinite(v));

// Cross-type reorder for the merged Collection home. The dragged row may be a
// link ("article") or a snippet ("passage"); its NEW neighbours may be either
// type. We bracket the drop slot with the neighbours' `collection_position`
// values (same fractional-index scheme as the per-type reorders) and write the
// midpoint onto the dragged row's own table. `position` (the per-type Archive
// order) is left untouched. See src/lib/collection.ts (bracketFor).
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, type, prevPosition, nextPosition } = await req.json();

  if (typeof id !== "string" || !id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }
  if (type !== "article" && type !== "passage" && type !== "list") {
    return NextResponse.json({ error: "Invalid type" }, { status: 400 });
  }
  if (!isFiniteOrNull(prevPosition) || !isFiniteOrNull(nextPosition)) {
    return NextResponse.json({ error: "Invalid position values" }, { status: 400 });
  }

  const collection_position = between(prevPosition ?? null, nextPosition ?? null);
  if (type === "article") {
    await updateItem(session.user.id, id, { collection_position });
  } else if (type === "passage") {
    await updateSnippet(session.user.id, id, { collection_position });
  } else {
    await updateList(session.user.id, id, { collection_position });
  }
  return NextResponse.json({ collection_position });
});
