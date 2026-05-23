import { NextResponse } from "next/server";
import sanitizeHtml from "sanitize-html";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { validatePublicUrl } from "@/lib/validate-url";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

const ALLOWED_TAGS = [
  "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
  "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
  "th", "td", "div", "span", "hr",
];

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
  const { url, title, content_html, excerpt, cover_url } = body;

  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  // SSRF guard
  try {
    validatePublicUrl(url);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  // Sanitize client-supplied HTML server-side before storage.
  // Uses sanitize-html (no DOM dependency) so this route never loads jsdom.
  const cleanHtml = sanitizeHtml(
    typeof content_html === "string" ? content_html : "",
    {
      allowedTags: ALLOWED_TAGS,
      allowedAttributes: { "*": ["href", "src", "alt", "title", "target", "rel"] },
      allowedSchemes: ["https", "http", "mailto"],
      disallowedTagsMode: "discard",
    }
  );

  // Validate client-supplied cover_url
  let safeCoverUrl: string | null = null;
  if (typeof cover_url === "string" && cover_url) {
    try {
      validatePublicUrl(cover_url);
      const parsed = new URL(cover_url);
      if (parsed.protocol === "https:") safeCoverUrl = cover_url;
    } catch {
      safeCoverUrl = null;
    }
  }

  // Server-side metadata fetch for reliable title + thumbnail regardless of client CORS.
  // 5 s cap keeps total route time safely under Vercel's 10 s function limit.
  const clientTitle = typeof title === "string" ? title.slice(0, 500) : null;
  const hostname = new URL(url).hostname;
  const metaResult = await fetchPageMeta(url, 5_000).catch(() => null);

  // Use server og:title unless client already provided a real title (not just hostname fallback)
  const resolvedTitle = (clientTitle && clientTitle !== hostname)
    ? clientTitle
    : (metaResult?.title ?? clientTitle ?? hostname);

  // Server og:image fills in when client didn't get one (e.g. CORS blocked)
  const resolvedCoverUrl = safeCoverUrl ?? metaResult?.cover_url ?? null;

  // Prefer client Readability excerpt (richer); fall back to server og:description
  const resolvedExcerpt = typeof excerpt === "string"
    ? excerpt.slice(0, 200)
    : (metaResult?.excerpt ?? "");

  const position = await getTopPosition(session.user.id);
  const item = await createItem(session.user.id, {
    type: "link",
    url,
    title: resolvedTitle,
    cover_url: resolvedCoverUrl,
    excerpt: resolvedExcerpt,
    content_html: cleanHtml,
    position,
    is_read: false,
    archival_status: "active",
  });

  return NextResponse.json({ item }, { status: 201 });
});
