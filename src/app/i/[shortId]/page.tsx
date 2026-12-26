import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { resolveShareShortId } from "@/lib/shares-db";
import { buildWarmShareRedirect } from "@/lib/share-warm-redirect";
import { logger } from "@/lib/logger";
import ShareLinkNotFound from "@/components/ShareLinkNotFound";

// /i/<short> — a shared passage's deep link (the canonical marketing/share URL
// is apex-level: atrm.app/i/<short>, which the apex redirect forwards here).
// Addressed (email) shares are RECIPIENT-ONLY: for the addressed recipient it
// opens the shared passage (its materialized inbox row — or the saved row if
// already accepted); anyone else gets a "Passage not found" dialog and lands on
// home. Existence is never leaked to non-recipients. Copy-link TEMPLATE shares
// (status 'link') are the deliberate exception: any signed-in opener claims
// their own copy (see resolveShareShortId).
export default async function ShareLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ shortId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  const { shortId } = await params;
  if (!session?.user) {
    // Signed-out opener: try the WARM landing ("Read: {Title}") before the cold
    // login. Best-effort — any miss (no signing key, no title, no apex origin)
    // falls back to the plain login redirect, identical to the previous behavior.
    const warm = await warmLandingRedirect(shortId, await searchParams);
    redirect(warm ?? `/login?callbackUrl=${encodeURIComponent(`/i/${shortId}`)}`);
  }

  const resolved = await resolveShareShortId(session.user.id, shortId);

  if (resolved.ok) {
    logger.info("share.link_opened", { kind: resolved.kind });
    // Inbox rows land ON the Inbox (owner ruling): the passage opens as the
    // reader OVERLAY (`?open=` → pushState), so Back closes to the Inbox — a
    // structural guarantee that never touches the login history entry
    // (the previous server-redirect landing left Back pointing at /login).
    if (resolved.kind === "snippet") {
      redirect(resolved.inbox ? `/inbox?open=${resolved.rowId}` : `/passages/${resolved.rowId}`);
    }
    // A shared list opens its detail screen once saved; while still in the
    // Inbox its card is right at the top.
    if (resolved.kind === "list") {
      redirect(resolved.inbox ? `/inbox` : `/lists/${resolved.rowId}`);
    }
    // Article shares have no in-app reader — land on the Inbox where the card is.
    redirect(`/inbox`);
  }

  logger.info("share.link_denied", { reason: resolved.reason });
  // Client component: shows the dialog, emits the PostHog event, OK → home.
  return <ShareLinkNotFound reason={resolved.reason} />;
}

// Build the warm-landing URL for a signed-out opener, or null to fall back to
// login. Only when LANDING_ORIGIN is configured (where the apex actually serves
// the landing) — otherwise "/" redirects into /app and we should go straight to
// login. Best-effort: any header hiccup falls back to login.
const SAFE_HOST_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

async function warmLandingRedirect(
  shortId: string,
  searchParams: Record<string, string | string[] | undefined>
): Promise<string | null> {
  try {
    if (!process.env.LANDING_ORIGIN) return null;
    let origin = process.env.NEXT_PUBLIC_APP_ORIGIN?.replace(/\/+$/, "") || "";
    if (!origin && process.env.NEXT_PUBLIC_APP_DOMAIN) {
      origin = `https://${process.env.NEXT_PUBLIC_APP_DOMAIN}`;
    }
    if (!origin) {
      const h = await headers();
      const host = h.get("host")?.trim() ?? "";
      if (!host || !SAFE_HOST_RE.test(host)) return null;
      const rawProto = (h.get("x-forwarded-proto") ?? "https").split(",")[0]?.trim().toLowerCase();
      const proto = rawProto === "http" ? "http" : "https";
      origin = `${proto}://${host}`;
    }
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) {
      if (typeof v === "string") search.set(k, v);
    }
    const url = buildWarmShareRedirect({ shortId, origin, search });
    if (url) logger.info("share.link_warm_landing", {});
    return url;
  } catch (error) {
    logger.warn("share.link_warm_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
