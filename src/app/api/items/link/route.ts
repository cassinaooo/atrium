import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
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

  const body = await req.json();
  const { url } = body;

  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  // SSRF guard
  try {
    validatePublicUrl(url);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  // Server-side metadata fetch — title, og:image, og:description.
  // 5 s cap keeps total route time safely under Vercel's 10 s function limit.
  const hostname = new URL(url).hostname;
  const metaResult = await fetchPageMeta(url, 5_000).catch(() => null);

  const position = await getTopPosition(session.user.id);
  const item = await createItem(session.user.id, {
    type: "link",
    url,
    title: metaResult?.title ?? hostname,
    cover_url: metaResult?.cover_url ?? null,
    // Site logo for the card thumbnail. Fall back to the conventional
    // /favicon.ico even when metadata fetch failed entirely.
    favicon_url: metaResult?.favicon_url ?? `https://${hostname}/favicon.ico`,
    excerpt: metaResult?.excerpt ?? "",
    content_html: null,
    position,
    is_read: false,
    archival_status: "active",
  });

  return NextResponse.json({ item }, { status: 201 });
});
