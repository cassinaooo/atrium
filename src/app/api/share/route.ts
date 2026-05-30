import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { createDraft } from "@/lib/snippets-db";
import { extractFromUrl } from "@/lib/extract";
import { classifyShare } from "@/lib/classify-share";
import { validatePublicUrl } from "@/lib/validate-url";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Web Share Target API handler. Routes shared content intelligently:
//   - A bare URL (one URL, nothing else) -> Reading List (extract + save).
//   - Anything else (text, or text with a URL mixed in) -> new-snippet draft;
//     redirect to the editor pre-filled via a single-use draft id.
export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  // 10 shares per minute per user
  if (!rateLimit(`share:${session.user.id}`, 10, 60_000)) {
    return NextResponse.redirect(new URL("/?error=rate_limited", req.url));
  }

  const formData = await req.formData();
  const shared = classifyShare({
    title: formData.get("title") as string | null,
    text: formData.get("text") as string | null,
    url: formData.get("url") as string | null,
  });

  if (shared.kind === "empty") {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // --- Snippet branch: stash a draft and hand off to the editor ---
  if (shared.kind === "snippet") {
    const draftId = await createDraft(session.user.id, {
      title: null,
      body_markdown: shared.snippet.text,
      raw_html: null, // share-target text has no HTML flavour
      source_url: shared.snippet.sourceUrl,
    });
    return NextResponse.redirect(
      new URL(`/snippets/new?draft=${draftId}`, req.url)
    );
  }

  // --- URL branch: existing Reading List add-link flow ---
  const rawUrl = shared.url;

  // SSRF guard — validate before any network activity
  try {
    validatePublicUrl(rawUrl);
  } catch {
    return NextResponse.redirect(new URL("/?error=invalid_url", req.url));
  }

  try {
    const [extracted, position] = await Promise.all([
      extractFromUrl(rawUrl),
      getTopPosition(session.user.id),
    ]);

    await createItem(session.user.id, {
      type: "link",
      url: rawUrl,
      position,
      is_read: false,
      archival_status: "active",
      ...extracted,
    });
  } catch {
    // Best-effort: save with minimal metadata if extraction fails
    const position = await getTopPosition(session.user.id);
    await createItem(session.user.id, {
      type: "link",
      url: rawUrl,
      title: new URL(rawUrl).hostname,
      cover_url: null,
      excerpt: null,
      content_html: null,
      position,
      is_read: false,
      archival_status: "active",
    });
  }

  return NextResponse.redirect(new URL("/", req.url));
});
