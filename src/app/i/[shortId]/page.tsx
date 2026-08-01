import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getShareTitleByShortId, resolveShareShortId } from "@/lib/shares-db";
import { loadSigningKey } from "@/lib/share-title-token";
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

// Build the signed warm-landing URL for a signed-out opener, or null to fall
// back to login. Best-effort: swallows any failure (title lookup, header read,
// signing) so a share link never dead-ends on an infra hiccup.
async function warmLandingRedirect(
  shortId: string,
  searchParams: Record<string, string | string[] | undefined>
): Promise<string | null> {
  try {
    const key = await loadSigningKey(process.env.SHARE_TITLE_SIGNING_JWK);
    if (!key) return null;
    const h = await headers();
    const host = h.get("host");
    if (!host) return null;
    const proto = h.get("x-forwarded-proto") ?? "https";
    const title = await getShareTitleByShortId(shortId);
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) {
      if (typeof v === "string") search.set(k, v);
    }
    const url = await buildWarmShareRedirect({
      shortId,
      title,
      origin: `${proto}://${host}`,
      key,
      search,
    });
    if (url) logger.info("share.link_warm_landing", {});
    return url;
  } catch (error) {
    logger.warn("share.link_warm_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
