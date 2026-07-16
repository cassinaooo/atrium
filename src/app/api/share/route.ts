import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { createDraft } from "@/lib/snippets-db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { classifyShare } from "@/lib/classify-share";
import { validatePublicUrl } from "@/lib/validate-url";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// The share target is a POST. Redirect with 303 See Other (NOT the default 307,
// which preserves the method) so the browser/Android intent handler follows the
// Location with a GET. A 307 here re-POSTs to GET-only pages like "/" or
// "/login", which 405s and makes the installed PWA appear to crash on launch.
function seeOther(path: string, req: Request): NextResponse {
  return NextResponse.redirect(new URL(path, req.url), 303);
}

// Web Share Target API handler. Routes shared content intelligently:
//   - A bare URL (one URL, nothing else) -> Reading List (fetch metadata + save).
//   - Anything else (text, or text with a URL mixed in) -> new-snippet draft;
//     redirect to the editor pre-filled via a single-use draft id.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return seeOther("/login", req);
  }

  // 10 shares per minute per user
  if (!rateLimit(`share:${session.user.id}`, 10, 60_000)) {
    return seeOther("/?error=rate_limited", req);
  }

  const formData = await req.formData();
  const shared = classifyShare({
    title: formData.get("title") as string | null,
    text: formData.get("text") as string | null,
    url: formData.get("url") as string | null,
  });

  if (shared.kind === "empty") {
    return seeOther("/", req);
  }

  // --- Snippet branch: stash a draft and hand off to the editor ---
  if (shared.kind === "snippet") {
    const draftId = await createDraft(session.user.id, {
      title: null,
      body_markdown: shared.snippet.text,
      raw_html: null, // share-target text has no HTML flavour
      source_url: shared.snippet.sourceUrl,
    });
    return seeOther(`/passages/new?draft=${draftId}`, req);
  }

  // --- URL branch: Reading List add-link flow. Uses fetchPageMeta (regex, no
  // DOM) — the same jsdom-free path as the link route. (extractFromUrl pulled
  // in jsdom, which crashes the whole route on Vercel's Node runtime.) ---
  const rawUrl = shared.url;

  // SSRF guard — validate before any network activity
  try {
    validatePublicUrl(rawUrl);
  } catch {
    return seeOther("/?error=invalid_url", req);
  }

  const hostname = new URL(rawUrl).hostname;
  const meta = await fetchPageMeta(rawUrl, 5_000).catch(() => null);
  const position = await getTopPosition(session.user.id);

  await createItem(session.user.id, {
    type: "link",
    url: rawUrl,
    title: meta?.title ?? hostname,
    cover_url: meta?.cover_url ?? null,
    excerpt: meta?.excerpt ?? "",
    content_html: null,
    position,
    is_read: false,
    archival_status: "active",
  });

  return seeOther("/", req);
});
