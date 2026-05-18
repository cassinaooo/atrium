import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getUserId, getTopPosition } from "@/lib/db";
import { createServiceClient } from "@/lib/supabase";

export const runtime = "nodejs";

// Returns a signed upload URL for the client to PUT the file directly to Supabase Storage.
// After upload the client calls /api/items/file/confirm to create the DB record.
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { fileName, contentType } = await req.json();
  if (!fileName || !contentType) {
    return NextResponse.json(
      { error: "Missing fileName or contentType" },
      { status: 400 }
    );
  }

  const type = contentType === "application/pdf" ? "pdf" : "epub";
  if (!["pdf", "epub"].includes(type)) {
    return NextResponse.json({ error: "Unsupported file type" }, { status: 400 });
  }

  const userId = await getUserId(session.user.id);
  if (!userId) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const filePath = `${userId}/${Date.now()}-${fileName}`;
  const db = createServiceClient();

  const { data, error } = await db.storage
    .from("reader-files")
    .createSignedUploadUrl(filePath);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ signedUrl: data.signedUrl, filePath, type });
}
