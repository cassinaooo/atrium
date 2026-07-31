"use client";

import { useEffect, useRef } from "react";
import { useSharedItems } from "@/context/SharedContext";
import { useReader } from "@/context/ReaderProvider";
import CollectionRow from "./CollectionRow";
import { ListSkeleton } from "./skeletons";
import InboxNotificationGate from "./InboxNotificationGate";

// The Inbox (the /inbox route): shares other users sent to this account, as
// MATERIALIZED rows rendered with the SAME CollectionRow the Collection and
// Archive use — only the menu differs (Save / Dismiss) and the meta line shows
// "from {sender}" instead of listening time / host.
export default function SharedList() {
  const { entries, loading, saveEntry, dismissEntry } = useSharedItems();
  const { openReader } = useReader();

  // /i/<short> share-link landing: the /i page redirects inbox passages here as
  // /inbox?open=<rowId> so the reading view opens as the OVERLAY on top of the
  // Inbox — Back then structurally closes to the Inbox (owner ruling) instead of
  // re-entering the history's /login entry. window.location (not
  // useSearchParams) on purpose: one-shot after load, no Suspense boundary
  // needed. A stale/foreign id just leaves the Inbox showing.
  const openedRef = useRef(false);
  useEffect(() => {
    if (loading || openedRef.current) return;
    openedRef.current = true;
    const openId = new URLSearchParams(window.location.search).get("open");
    if (!openId) return;
    // Drop the param from the /inbox history entry BEFORE the overlay pushes
    // /passages/<id>, so Back lands on a clean /inbox.
    window.history.replaceState(null, "", window.location.pathname);
    const entry = entries.find((e) => e.kind === "passage" && e.snippet?.id === openId);
    if (entry?.snippet) openReader(entry.snippet);
  }, [loading, entries, openReader]);

  return (
    <>
      {/* The notification pre-permission ask lives here now (moved off Home so the
          first Home render stays calm). Mounted once the Inbox has loaded — even on
          an empty inbox — so the unconditional first-visit opportunity can fire; it
          also carries the share-gated second opportunity. */}
      {!loading && <InboxNotificationGate hasReceivedShares={entries.length > 0} />}
      {loading ? (
        <ListSkeleton />
      ) : entries.length === 0 ? (
        <div className="empty" data-testid="shared-empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>
            Nothing in your inbox. When a friend sends you something, it appears here.
          </p>
        </div>
      ) : (
        <div className="list">
          {entries.map((e) => (
            <CollectionRow
              key={e.shareId}
              entry={
                e.kind === "article"
                  ? { kind: "article", id: e.item!.id, order: 0, item: e.item! }
                  : e.kind === "list"
                    ? { kind: "list", id: e.list!.id, order: 0, list: e.list! }
                    : { kind: "passage", id: e.snippet!.id, order: 0, snippet: e.snippet! }
              }
              variant="inbox"
              inboxActions={{
                onSave: () => saveEntry(e.shareId),
                onDismiss: () => dismissEntry(e.shareId),
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
