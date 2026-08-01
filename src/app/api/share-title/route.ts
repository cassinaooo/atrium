import { NextResponse } from "next/server";
import { withLogging } from "@/lib/with-logging";
import { rateLimit } from "@/lib/rate-limit";
import { isShortId } from "@/lib/short-id";
import { getShareTitleByShortId } from "@/lib/shares-db";

export const runtime = "nodejs";

// The passage/list title behind a share short id — for the landing's
// "Read: {Title}" CTA. UNAUTHENTICATED by design: the short id IS the token.
// Titles are not sensitive (owner ruling — anyone holding an app-generated
// share link may see the title), and a 7-char nanoid is unguessable, so
// possessing a valid short id is authorization enough. The landing is a static
// bundle served same-origin at the apex, so it fetches this instead of doing a
// DB trip it can't do itself.
//
// Cheap-reject invalid ids BEFORE touching the DB (shape check) so garbage /
// enumeration attempts never cost a query. A modest per-IP rate limit bounds
// abuse of the remaining (well-formed) lookups.
export const GET = withLogging(async (req) => {
  const shortId = new URL(req.url).searchParams.get("i") ?? "";

  // Shape gate first — no DB round-trip for ids that can't exist.
  if (!isShortId(shortId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!rateLimit(`share-title:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const title = await getShareTitleByShortId(shortId);
  if (!title) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Public + short-lived: the title is stable and not sensitive, so shared
  // caches may hold it briefly (keeps repeat landing hits off the DB).
  return NextResponse.json(
    { title },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
});
