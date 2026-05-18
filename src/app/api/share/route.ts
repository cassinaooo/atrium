import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { extractFromUrl } from "@/lib/extract";

export const runtime = "nodejs";

// Web Share Target API handler - receives shared URLs from Android
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  const formData = await req.formData();
  const url =
    (formData.get("url") as string) ||
    (formData.get("text") as string) ||
    "";

  if (!url) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  try {
    const [extracted, position] = await Promise.all([
      extractFromUrl(url),
      getTopPosition(session.user.id),
    ]);

    await createItem(session.user.id, {
      type: "link",
      url,
      position,
      is_read: false,
      ...extracted,
      file_path: null,
    });
  } catch {
    // Best-effort: save with minimal metadata if extraction fails
    const position = await getTopPosition(session.user.id);
    await createItem(session.user.id, {
      type: "link",
      url,
      title: url,
      cover_url: null,
      excerpt: null,
      content_html: null,
      file_path: null,
      position,
      is_read: false,
    });
  }

  return NextResponse.redirect(new URL("/", req.url));
}
