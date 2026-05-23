import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createItem, getTopPosition } from "@/lib/db";
import { extractFromUrl } from "@/lib/extract";
import { validatePublicUrl } from "@/lib/validate-url";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Web Share Target API handler — receives shared URLs from Android.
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
  const rawUrl =
    (formData.get("url") as string) ||
    (formData.get("text") as string) ||
    "";

  if (!rawUrl) {
    return NextResponse.redirect(new URL("/", req.url));
  }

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
