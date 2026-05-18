import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { filePath, type, title } = await req.json();
  if (!filePath || !type || !title) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  const position = await getTopPosition(session.user.id);

  const item = await createItem(session.user.id, {
    type,
    title,
    url: null,
    cover_url: null,
    excerpt: null,
    content_html: null,
    file_path: filePath,
    position,
    is_read: false,
  });

  return NextResponse.json({ item }, { status: 201 });
}
