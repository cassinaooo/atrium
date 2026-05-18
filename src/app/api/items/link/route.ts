import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { extractFromUrl } from "@/lib/extract";
import { validatePublicUrl } from "@/lib/validate-url";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 10 saves per minute per user
  if (!rateLimit(`link:${session.user.id}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { url } = await req.json();
  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  // SSRF guard
  try {
    validatePublicUrl(url);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  const position = await getTopPosition(session.user.id);

  let extracted;
  try {
    extracted = await extractFromUrl(url);
  } catch {
    extracted = {
      title: new URL(url).hostname,
      content_html: "",
      excerpt: "",
      cover_url: null,
    };
  }

  const item = await createItem(session.user.id, {
    type: "link",
    url,
    position,
    is_read: false,
    ...extracted,
    file_path: null,
  });

  return NextResponse.json({ item }, { status: 201 });
});
