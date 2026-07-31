import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { resolveShareShortId } from "@/lib/shares-db";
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
}: {
  params: Promise<{ shortId: string }>;
}) {
  const session = await auth();
  const { shortId } = await params;
  if (!session?.user) redirect(`/login?callbackUrl=${encodeURIComponent(`/i/${shortId}`)}`);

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
