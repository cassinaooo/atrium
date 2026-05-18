import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getUserId, getTopPosition } from "@/lib/db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const ALLOWED_TYPES = new Set(["pdf", "epub"]);

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { filePath, type, title } = await req.json();

  if (!filePath || typeof filePath !== "string" ||
      !type || typeof type !== "string" ||
      !title || typeof title !== "string") {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  // Validate type against allowlist
  if (!ALLOWED_TYPES.has(type)) {
    return NextResponse.json({ error: "Invalid file type" }, { status: 400 });
  }

  // Validate filePath starts with the authenticated user's own storage prefix
  // and contains no path traversal sequences
  const userId = await getUserId(session.user.id);
  if (!userId) return NextResponse.json({ error: "User not found" }, { status: 404 });

  if (!filePath.startsWith(`${userId}/`) || filePath.includes("..")) {
    return NextResponse.json({ error: "Invalid file path" }, { status: 403 });
  }

  const position = await getTopPosition(session.user.id);

  const item = await createItem(session.user.id, {
    type: type as "pdf" | "epub",
    title: title.slice(0, 500),
    url: null,
    cover_url: null,
    excerpt: null,
    content_html: null,
    file_path: filePath,
    position,
    is_read: false,
  });

  logger.info("item.confirmed", { type });
  return NextResponse.json({ item }, { status: 201 });
});
