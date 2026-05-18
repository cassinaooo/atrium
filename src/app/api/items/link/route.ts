import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { extractFromUrl } from "@/lib/extract";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { url } = await req.json();
  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  const [extracted, position] = await Promise.all([
    extractFromUrl(url),
    getTopPosition(session.user.id),
  ]);

  const item = await createItem(session.user.id, {
    type: "link",
    url,
    position,
    is_read: false,
    ...extracted,
    file_path: null,
  });

  return NextResponse.json({ item }, { status: 201 });
}
