import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserId } from "@/lib/db";
import { createServiceClient } from "@/lib/supabase";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const ALLOWED_TYPES: Record<string, "pdf" | "epub"> = {
  "application/pdf": "pdf",
  "application/epub+zip": "epub",
};

// Returns a signed upload URL for the client to PUT the file directly to Supabase Storage.
// After upload, the client calls /api/items/file/confirm to create the DB record.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 20 uploads per hour per user
  if (!rateLimit(`upload:${session.user.id}`, 20, 60 * 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { fileName, contentType } = await req.json();

  if (!fileName || typeof fileName !== "string" || !contentType || typeof contentType !== "string") {
    return NextResponse.json({ error: "Missing fileName or contentType" }, { status: 400 });
  }

  // Strict content-type allowlist — never trust client-supplied type alone
  const type = ALLOWED_TYPES[contentType];
  if (!type) {
    return NextResponse.json(
      { error: "Only PDF (application/pdf) and EPUB (application/epub+zip) files are supported" },
      { status: 400 }
    );
  }

  // Sanitize filename: strip path separators, allow only safe characters, cap length
  const safeName = fileName
    .replace(/[/\\]/g, "")
    .replace(/[^a-zA-Z0-9._\- ]/g, "_")
    .slice(0, 200);

  const userId = await getUserId(session.user.id);
  if (!userId) return NextResponse.json({ error: "User not found" }, { status: 404 });

  // Storage path is constructed server-side; client never controls the directory prefix
  const filePath = `${userId}/${Date.now()}-${safeName}`;
  const db = createServiceClient();

  const { data, error } = await db.storage
    .from("reader-files")
    .createSignedUploadUrl(filePath);

  if (error) {
    logger.error("upload.url_failed", { type });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  logger.info("upload.url_generated", { type });
  return NextResponse.json({ signedUrl: data.signedUrl, filePath, type });
});
