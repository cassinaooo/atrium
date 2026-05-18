import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserId } from "@/lib/db";
import { createServiceClient } from "@/lib/supabase";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Returns a short-lived signed download URL for a file owned by the requesting user.
// Signed URL generation is always server-side to prevent cross-user file access.
export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const db = createServiceClient();
  const userId = await getUserId(session.user.id);
  if (!userId) return NextResponse.json({ error: "User not found" }, { status: 404 });

  // Fetch the item and verify ownership before generating the URL
  const { data: item, error: itemError } = await db
    .from("items")
    .select("file_path, user_id")
    .eq("id", id)
    .eq("user_id", userId)
    .single();

  if (itemError || !item) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!item.file_path) {
    return NextResponse.json({ error: "No file associated" }, { status: 400 });
  }

  const { data, error } = await db.storage
    .from("reader-files")
    .createSignedUrl(item.file_path, 3600);

  if (error || !data) {
    return NextResponse.json({ error: "Could not generate URL" }, { status: 500 });
  }

  return NextResponse.json({ url: data.signedUrl });
});
