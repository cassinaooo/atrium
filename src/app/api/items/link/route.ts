import { NextResponse } from "next/server";
import { JSDOM } from "jsdom";
import createDOMPurify from "dompurify";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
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
const ALLOWED_ATTR = ["href", "src", "alt", "title", "target", "rel"];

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

  // SSRF guard — still validate the URL even though we no longer fetch it server-side
  try {
    validatePublicUrl(url);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  // Sanitize client-supplied HTML server-side before storage
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const DOMPurify = createDOMPurify(new JSDOM("").window as any);
  const cleanHtml = DOMPurify.sanitize(
    typeof content_html === "string" ? content_html : "",
    { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false, FORCE_BODY: true }
  );

  // Validate cover_url is a safe public HTTPS URL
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

  const position = await getTopPosition(session.user.id);
  const item = await createItem(session.user.id, {
    type: "link",
    url,
    title: typeof title === "string" ? title.slice(0, 500) : new URL(url).hostname,
    cover_url: safeCoverUrl,
    excerpt: typeof excerpt === "string" ? excerpt.slice(0, 200) : "",
    content_html: cleanHtml,
    file_path: null,
    position,
    is_read: false,
  });

  return NextResponse.json({ item }, { status: 201 });
});
